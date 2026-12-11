import crypto from 'crypto';
import { and, desc, eq, gt, isNull, or, sql } from 'drizzle-orm';
import { db } from '@/lib/db';
import { runCrossOrg, runWithOrg } from '@/lib/db/org-context';
import { apiTokens, profiles } from '@/lib/db/schema';
import { orgMemberCondition, orgMembershipRowCondition } from '@/lib/orgs/membership';
import { orgActiveCondition } from '@/lib/orgs/status';

/**
 * Personal access tokens for the MCP endpoint (RFC §7.2).
 *
 * Shape: `query_<43 base64url chars>` — 32 bytes of CSPRNG entropy. The
 * `query_` prefix exists so a leaked token is identifiable on sight, and so we
 * can register the pattern with secret-scanning providers later. It is also
 * the discriminator that keeps the OAuth path open (RFC §7.3): a future JWT
 * access token simply won't start with it.
 */
export const TOKEN_PREFIX = 'query_';

/** Bytes of entropy in the random part of a token. */
const TOKEN_BYTES = 32;

/** Chars of the random part kept in the displayable prefix. */
const PREFIX_RANDOM_CHARS = 6;

/** Per-user cap on live personal tokens (RFC §7.2 "Limits"). OAuth grants don't count: each comes from a sign-in. */
export const MAX_TOKENS_PER_USER = 10;

/**
 * `last_used_at` is a display field, not an audit record — the audit log
 * covers that. Writing it on every request would add a row update to the hot
 * path for no user-visible gain, so it is only refreshed once per interval.
 */
const LAST_USED_WRITE_INTERVAL_MS = 60_000;

export interface CreatedToken {
  id: string;
  name: string;
  prefix: string;
  createdAt: Date;
  /** The raw secret. Returned exactly once, at creation, and never stored. */
  token: string;
}

export interface TokenSummary {
  id: string;
  name: string;
  prefix: string;
  lastUsedAt: Date | null;
  createdAt: Date;
  /** Set for an OAuth grant (src/lib/mcp-server/oauth/): the app that signed in. Null for a personal token. */
  oauthClientName: string | null;
}

export interface ResolvedToken {
  tokenId: string;
  userId: string;
  email: string;
  /** The org the token was minted in. Every MCP tool acts in it. */
  orgId: string;
}

/** Generates a raw token. Never persisted — only its hash is. */
export function generateRawToken(): string {
  return TOKEN_PREFIX + crypto.randomBytes(TOKEN_BYTES).toString('base64url');
}

/** SHA-256 hex of a raw token. The only form we ever store or compare. */
export function hashToken(raw: string): string {
  return crypto.createHash('sha256').update(raw, 'utf8').digest('hex');
}

/**
 * True if `raw` is shaped like one of our tokens.
 *
 * Cheap structural gate in front of the database so malformed Authorization
 * headers (and future JWT access tokens) never reach the hash lookup.
 */
export function looksLikeApiToken(raw: string): boolean {
  return new RegExp(`^${TOKEN_PREFIX}[A-Za-z0-9_-]{20,}$`).test(raw);
}

/** The displayable head of a token, e.g. `query_Ab3xY9`. */
export function tokenPrefix(raw: string): string {
  return raw.slice(0, TOKEN_PREFIX.length + PREFIX_RANDOM_CHARS);
}

/**
 * Identify a presented credential for the audit trail *only* — including
 * tokens that have been revoked, which `resolveToken` deliberately refuses.
 *
 * This grants nothing: callers use it after auth has already failed, so that a
 * failure row can name the token instead of being anonymous. That is what
 * turns "someone is probing" into "the token I revoked on Tuesday is still in
 * use, from this address".
 */
export async function identifyTokenForAudit(
  raw: string,
): Promise<{ tokenId: string; userId: string; orgId: string; expiredGrant: boolean } | null> {
  if (!looksLikeApiToken(raw)) return null;

  // org-scope: the token is the grant; its row names the org it acts in.
  const [row] = await runCrossOrg('a token names its org', () => db
    .select({ tokenId: apiTokens.id, userId: apiTokens.userId, orgId: apiTokens.orgId, expiresAt: apiTokens.expiresAt, revokedAt: apiTokens.revokedAt, refreshExpiresAt: apiTokens.refreshExpiresAt })
    .from(apiTokens)
    .where(eq(apiTokens.tokenHash, hashToken(raw)))
    .limit(1));

  if (!row) return null;
  const { expiresAt, revokedAt, refreshExpiresAt, ...identity } = row;
  // A live OAuth grant's access token past its hour (the grant itself still
  // refreshable): the client refreshes on the 401, which is routine, not a
  // failure worth a row. A dead grant's token still gets one.
  const now = Date.now();
  const expiredGrant = Boolean(expiresAt && !revokedAt && expiresAt.getTime() <= now && refreshExpiresAt && refreshExpiresAt.getTime() > now);
  return { ...identity, expiredGrant };
}

export class TokenLimitError extends Error {
  constructor(readonly limit: number) {
    // The cap counts every org's tokens; the list shows only the current org's.
    super(`You already have ${limit} active tokens across your organizations. Revoke one before creating another.`);
    this.name = 'TokenLimitError';
  }
}

/**
 * Mints a token for `userId` in `orgId`, the org its MCP calls will act in.
 * The raw value in the result is the only copy that will ever exist outside
 * the caller's hands.
 */
export async function createToken(userId: string, orgId: string, name: string): Promise<CreatedToken> {
  const [{ count }] = await runCrossOrg('per-user token cap', () => db
    .select({ count: sql<number>`count(*)::int` })
    // org-scope: the cap is per user (RFC §7.2), counting their live tokens in every org.
    .from(apiTokens)
    .where(and(eq(apiTokens.userId, userId), isNull(apiTokens.revokedAt), isNull(apiTokens.oauthClientHash))));

  if (count >= MAX_TOKENS_PER_USER) {
    throw new TokenLimitError(MAX_TOKENS_PER_USER);
  }

  const raw = generateRawToken();

  const [row] = await db
    .insert(apiTokens)
    .values({
      orgId,
      userId,
      name: name.trim(),
      tokenHash: hashToken(raw),
      prefix: tokenPrefix(raw),
    })
    .returning({ id: apiTokens.id, name: apiTokens.name, prefix: apiTokens.prefix, createdAt: apiTokens.createdAt });

  return { ...row, token: raw };
}

/**
 * Live tokens for a user in an org, newest first: personal tokens not revoked,
 * and OAuth grants whose refresh token can still be used. Never exposes hashes.
 */
export async function listTokens(userId: string, orgId: string): Promise<TokenSummary[]> {
  return db
    .select({
      id: apiTokens.id,
      name: apiTokens.name,
      prefix: apiTokens.prefix,
      lastUsedAt: apiTokens.lastUsedAt,
      createdAt: apiTokens.createdAt,
      oauthClientName: apiTokens.oauthClientName,
    })
    .from(apiTokens)
    .where(
      and(
        eq(apiTokens.userId, userId),
        eq(apiTokens.orgId, orgId),
        isNull(apiTokens.revokedAt),
        or(isNull(apiTokens.oauthClientHash), gt(apiTokens.refreshExpiresAt, sql`now()`)),
      ),
    )
    .orderBy(desc(apiTokens.createdAt));
}

/**
 * Revokes one of `userId`'s tokens. Scoped by user id in the WHERE clause so a
 * guessed token id cannot revoke somebody else's credential.
 *
 * Returns false if the token does not exist, belongs to another user or org,
 * or was already revoked.
 */
export async function revokeToken(userId: string, orgId: string, tokenId: string): Promise<boolean> {
  const revoked = await db
    .update(apiTokens)
    .set({ revokedAt: new Date() })
    .where(and(eq(apiTokens.id, tokenId), eq(apiTokens.userId, userId), eq(apiTokens.orgId, orgId), isNull(apiTokens.revokedAt)))
    .returning({ id: apiTokens.id });

  return revoked.length > 0;
}

/**
 * Resolves a raw bearer token to the acting user.
 *
 * This is the single point where a request acquires an identity — the MCP
 * tools never take a user id as an argument (RFC §6). Returns null for
 * unknown, malformed, revoked or expired tokens (only an OAuth grant's access
 * token expires), and for a disabled user's (disabling
 * revokes them too; this also covers a token minted in the same instant),
 * and for a token of a suspended org; the caller turns that into a 401
 * without distinguishing the cases.
 */
export async function resolveToken(raw: string): Promise<ResolvedToken | null> {
  if (!looksLikeApiToken(raw)) return null;

  // While the deployment's sign-in policy can't be read (getAuthSettings logs
  // why), its org's tokens are refused; other orgs' still resolve.
  const member = await orgMemberCondition(apiTokens.userId, apiTokens.orgId).catch(() => orgMembershipRowCondition(apiTokens.userId, apiTokens.orgId));
  const [row] = await runCrossOrg('a token names its org', () => db
    .select({
      tokenId: apiTokens.id,
      userId: apiTokens.userId,
      orgId: apiTokens.orgId,
      email: profiles.email,
      lastUsedAt: apiTokens.lastUsedAt,
    })
    // org-scope: the token is the grant; its row names the org it acts in.
    .from(apiTokens)
    .innerJoin(profiles, eq(apiTokens.userId, profiles.id))
    .where(
      and(
        eq(apiTokens.tokenHash, hashToken(raw)),
        isNull(apiTokens.revokedAt),
        or(isNull(apiTokens.expiresAt), gt(apiTokens.expiresAt, sql`now()`)),
        isNull(profiles.disabledAt),
        // Someone who left the org loses its tokens with it.
        member,
        orgActiveCondition(apiTokens.orgId),
      ),
    )
    .limit(1));

  if (!row) return null;

  if (shouldWriteLastUsed(row.lastUsedAt)) {
    // Fire-and-forget: a failed timestamp write must not fail the request.
    void runWithOrg(row.orgId, () => db
      .update(apiTokens)
      .set({ lastUsedAt: new Date() })
      .where(and(eq(apiTokens.id, row.tokenId), eq(apiTokens.orgId, row.orgId))))
      .catch((err) => console.error('[mcp-tokens] Failed to update last_used_at:', err));
  }

  return { tokenId: row.tokenId, userId: row.userId, email: row.email ?? '', orgId: row.orgId };
}

export function shouldWriteLastUsed(lastUsedAt: Date | null, now: number = Date.now()): boolean {
  if (!lastUsedAt) return true;
  return now - lastUsedAt.getTime() >= LAST_USED_WRITE_INTERVAL_MS;
}
