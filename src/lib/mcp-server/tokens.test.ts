import { PgDialect } from 'drizzle-orm/pg-core';
import { beforeEach, describe, expect, it, vi } from 'vitest';
import { SINGLE_ORG_ID } from '@/lib/db/schema';

interface TokenRow {
  tokenHash: string;
  revoked: boolean;
  disabled: boolean;
  orgId: string;
  /** A member of the token's org (the deployment's own org holds everyone). */
  member?: boolean;
  /** The token's org is suspended. */
  suspended?: boolean;
}

// resolveToken's lookup, against a fake that applies the query's own filters:
// a row is returned only if it passes each one the rendered WHERE contains.
// Drop a filter from the query and the fake stops applying it.
const tokenRows: TokenRow[] = [];
/** Each lookup's rendered WHERE. */
const wheres: string[] = [];
vi.mock('@/lib/db', () => {
  const dialect = new PgDialect();
  const lookup = (cond: Parameters<PgDialect['sqlToQuery']>[0]) => {
    const { sql, params } = dialect.sqlToQuery(cond);
    wheres.push(sql);
    const matches = tokenRows.filter(
      (row) =>
        sql.includes('"api_tokens"."token_hash" = $1') &&
        params[0] === row.tokenHash &&
        (!row.revoked || !sql.includes('"api_tokens"."revoked_at" is null')) &&
        (!row.disabled || !sql.includes('"profiles"."disabled_at" is null')) &&
        (row.member !== false || !sql.includes('exists (select 1 from "app"."org_memberships"')) &&
        (!row.suspended || !sql.includes(`exists (select 1 from "app"."organizations" where "app"."organizations"."id" = "app"."api_tokens"."org_id" and "app"."organizations"."status" = 'active')`)),
    );
    return matches.map((row) => ({ tokenId: 'token-id', userId: 'user-id', orgId: row.orgId, email: 'dev@example.com', lastUsedAt: new Date() }));
  };
  return {
    db: { select: () => ({ from: () => ({ innerJoin: () => ({ where: (cond: never) => ({ limit: async () => lookup(cond) }) }) }) }) },
  };
});
const getAuthSettings = vi.hoisted(() => vi.fn(async (_orgId: string) => ({ source: 'org-config', allowedEmailDomains: ['example.com'], allowedEmails: [] as string[] })));
vi.mock('@/lib/auth/config', () => ({ getAuthSettings }));

const {
  TOKEN_PREFIX,
  generateRawToken,
  hashToken,
  looksLikeApiToken,
  resolveToken,
  shouldWriteLastUsed,
  tokenPrefix,
} = await import('./tokens');

describe('generateRawToken', () => {
  it('produces a prefixed, URL-safe token', () => {
    const token = generateRawToken();
    expect(token.startsWith(TOKEN_PREFIX)).toBe(true);
    expect(token.slice(TOKEN_PREFIX.length)).toMatch(/^[A-Za-z0-9_-]+$/);
  });

  it('does not repeat', () => {
    const tokens = new Set(Array.from({ length: 100 }, generateRawToken));
    expect(tokens.size).toBe(100);
  });
});

describe('hashToken', () => {
  it('is stable and 64 hex chars', () => {
    const token = generateRawToken();
    expect(hashToken(token)).toBe(hashToken(token));
    expect(hashToken(token)).toMatch(/^[0-9a-f]{64}$/);
  });

  it('never returns the raw value', () => {
    const token = generateRawToken();
    expect(hashToken(token)).not.toContain(token.slice(TOKEN_PREFIX.length));
  });
});

describe('looksLikeApiToken', () => {
  it('accepts a freshly generated token', () => {
    expect(looksLikeApiToken(generateRawToken())).toBe(true);
  });

  it.each([
    ['', 'empty'],
    ['sk-ant-abc123', 'another vendor'],
    ['query_', 'prefix with no secret'],
    ['query_short', 'too short'],
    ['Query_' + 'a'.repeat(40), 'wrong-case prefix'],
    // A JWT is what OAuth would send. It must fall through rather than hit the
    // hash lookup, so the two credential formats can coexist later (RFC §7.3).
    ['eyJhbGciOiJIUzI1NiIsInR5cCI6IkpXVCJ9.eyJzdWIiOiIxIn0.sig', 'a JWT'],
  ])('rejects %s (%s)', (value) => {
    expect(looksLikeApiToken(value)).toBe(false);
  });
});

describe('tokenPrefix', () => {
  it('keeps the prefix plus six chars and reveals nothing more', () => {
    const token = generateRawToken();
    const prefix = tokenPrefix(token);
    expect(prefix).toHaveLength(TOKEN_PREFIX.length + 6);
    expect(token.startsWith(prefix)).toBe(true);
    expect(prefix.length).toBeLessThan(token.length / 2);
  });
});

describe('shouldWriteLastUsed', () => {
  const now = Date.UTC(2026, 7, 20, 12, 0, 0);

  it('writes when never used', () => {
    expect(shouldWriteLastUsed(null, now)).toBe(true);
  });

  it('skips a write inside the throttle interval', () => {
    expect(shouldWriteLastUsed(new Date(now - 30_000), now)).toBe(false);
  });

  it('writes once the interval has elapsed', () => {
    expect(shouldWriteLastUsed(new Date(now - 61_000), now)).toBe(true);
  });
});

describe('resolveToken', () => {
  const raw = generateRawToken();
  const row = (overrides: Partial<TokenRow> = {}) => tokenRows.push({ tokenHash: hashToken(raw), revoked: false, disabled: false, orgId: 'org-a', ...overrides });

  beforeEach(() => {
    tokenRows.length = 0;
  });

  it('resolves a live token of an active user', async () => {
    row();
    expect(await resolveToken(raw)).toEqual({ tokenId: 'token-id', userId: 'user-id', email: 'dev@example.com', orgId: 'org-a' });
  });

  // The token is the grant: the lookup is by hash alone, and the org its MCP
  // calls act in comes from the token's row.
  it("returns the org the token was minted in", async () => {
    row({ orgId: 'org-b' });
    expect(await resolveToken(raw)).toMatchObject({ tokenId: 'token-id', orgId: 'org-b' });
  });

  it("returns null once the user has left the token's org", async () => {
    row({ orgId: 'org-b', member: false });
    expect(await resolveToken(raw)).toBeNull();
  });

  it('returns null for a token of a suspended org', async () => {
    row({ orgId: 'org-b', suspended: true });
    expect(await resolveToken(raw)).toBeNull();
  });

  it('still resolves a token of an active org', async () => {
    row({ orgId: 'org-b', suspended: false });
    expect(await resolveToken(raw)).toMatchObject({ orgId: 'org-b' });
  });

  it('returns null for a disabled user, even with an unrevoked token', async () => {
    row({ disabled: true });
    expect(await resolveToken(raw)).toBeNull();
  });

  it('returns null for a revoked token or an unknown one', async () => {
    row({ revoked: true });
    expect(await resolveToken(raw)).toBeNull();
    expect(await resolveToken(generateRawToken())).toBeNull();
  });

  it("multi-tenant, while the deployment's sign-in policy can't be read, refuses its org's tokens and still resolves other orgs'", async () => {
    vi.stubEnv('MULTI_TENANT', 'true');
    getAuthSettings.mockRejectedValue(new Error('Sign-in settings unavailable'));
    try {
      // No membership row: the deployment's org admits it only through its policy.
      row({ orgId: SINGLE_ORG_ID, member: false });
      expect(await resolveToken(raw)).toBeNull();
      expect(wheres.at(-1)).not.toContain('"app"."api_tokens"."org_id" = $');

      tokenRows.length = 0;
      row({ orgId: 'org-b' });
      expect(await resolveToken(raw)).toMatchObject({ orgId: 'org-b' });
    } finally {
      vi.unstubAllEnvs();
      getAuthSettings.mockReset().mockResolvedValue({ source: 'org-config', allowedEmailDomains: ['example.com'], allowedEmails: [] });
    }
  });
});
