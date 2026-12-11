import { subscribeToProfileAccessChanges } from '@/lib/db/pg-notify';
import { SINGLE_ORG_ID, type ProfileRole } from '@/lib/db/schema';
import { normalizeEmail } from '@/lib/auth/validation';

// Server-only: who is an admin of which org. The deployment's own org reads
// profiles.role / profiles.disabled_at; any other org reads its org_memberships
// row (src/lib/orgs/membership.ts says why). Cached per process; every access
// change NOTIFYs (src/lib/roles/manage.ts, src/lib/roles/bootstrap.ts), which
// drops the cache in every process.

/** Impersonation expires on its own; an admin who forgets to exit isn't left acting as someone else. */
export const IMPERSONATION_MAX_AGE_SECONDS = 60 * 60;

export interface ProfileAccess {
  role: ProfileRole;
  disabled: boolean;
  profileId: string;
}

/** Cache key: org, then normalized email, or # and the profile id (getOrgRoleOfProfile; an email has no #). */
const cacheKey = (orgId: string, email: string) => `${orgId} ${email}`;
const profileCacheKey = (orgId: string, profileId: string) => `${orgId} #${profileId}`;

interface CachedAccess {
  access: ProfileAccess | null;
  loadedAt: number;
}

interface AccessCacheState {
  entries: Map<string, CachedAccess>;
  /** Bumped on every invalidation; a load started under an older generation isn't cached. */
  generation: number;
  subscribed: boolean;
}

declare global {
  var _profileAccessCache: AccessCacheState | undefined;
}

// Safety net for a NOTIFY lost while the listen connection was down: a role
// change or disable reaches every replica within this, even then.
const CACHE_TTL_MS = 30_000;

function state(): AccessCacheState {
  globalThis._profileAccessCache ??= { entries: new Map(), generation: 0, subscribed: false };
  return globalThis._profileAccessCache;
}

export function invalidateProfileAccessCache(): void {
  const s = state();
  s.entries.clear();
  s.generation++;
}

async function load(who: { email: string } | { profileId: string }, orgId: string): Promise<ProfileAccess | null> {
  // Imported lazily so importing this module (and mocking it in tests) doesn't open a pool.
  const [{ db }, { profiles, orgMemberships }, { and, eq }] = await Promise.all([
    import('@/lib/db'),
    import('@/lib/db/schema'),
    import('drizzle-orm'),
  ]);
  const match = 'email' in who ? eq(profiles.email, who.email) : eq(profiles.id, who.profileId);
  if (orgId !== SINGLE_ORG_ID) {
    // Disabling is per account, so a disabled profile is disabled in every org.
    const [member] = await db
      .select({ role: orgMemberships.role, disabledAt: profiles.disabledAt, profileId: profiles.id })
      .from(orgMemberships)
      .innerJoin(profiles, eq(orgMemberships.profileId, profiles.id))
      .where(and(eq(orgMemberships.orgId, orgId), match))
      .limit(1);
    return member ? { role: member.role, disabled: member.disabledAt !== null, profileId: member.profileId } : null;
  }
  const [row] = await db
    .select({ role: profiles.role, disabledAt: profiles.disabledAt, profileId: profiles.id })
    .from(profiles)
    .where(match)
    .limit(1);
  return row ? { role: row.role, disabled: row.disabledAt !== null, profileId: row.profileId } : null;
}

async function cachedAccess(key: string, opts: { fresh?: boolean }, read: () => Promise<ProfileAccess | null>): Promise<ProfileAccess | null> {
  const s = state();
  if (!s.subscribed) {
    // Flag only once subscribed, so a subscribe that throws is retried.
    subscribeToProfileAccessChanges(() => invalidateProfileAccessCache());
    s.subscribed = true;
  }
  const cached = s.entries.get(key);
  if (cached && !opts.fresh && Date.now() - cached.loadedAt < CACHE_TTL_MS) return cached.access;

  const generation = s.generation;
  const access = await read();
  if (s.generation === generation) s.entries.set(key, { access, loadedAt: Date.now() });
  return access;
}

/** The person's role in the org and whether they're disabled; null when they aren't in it (or have no profile yet). */
export async function getOrgAccess(email: string, orgId: string, opts: { fresh?: boolean } = {}): Promise<ProfileAccess | null> {
  const normalized = normalizeEmail(email);
  return cachedAccess(cacheKey(orgId, normalized), opts, () => load({ email: normalized }, orgId));
}

/**
 * The role in the org of profile `profileId` (a query's user, QueryLogContext.userId); null when it isn't in the org
 * or is disabled. Cached and invalidated with getOrgAccess's entries.
 */
export async function getOrgRoleOfProfile(profileId: string, orgId: string): Promise<ProfileRole | null> {
  const access = await cachedAccess(profileCacheKey(orgId, profileId), {}, () => load({ profileId }, orgId));
  return access && !access.disabled ? access.role : null;
}

export function isAdminRole(role: ProfileRole): boolean {
  return role === 'owner' || role === 'admin';
}

/** Owner or admin of the org, and not disabled. Pass the real session email where impersonation must not count. */
export async function isAdmin(email: string, orgId: string): Promise<boolean> {
  const access = await getOrgAccess(email, orgId);
  return Boolean(access && !access.disabled && isAdminRole(access.role));
}

/**
 * True only for an existing, disabled profile: an email that never signed in
 * isn't disabled. Per account, in every org: the deployment org's access is
 * the profile row itself.
 */
export async function isDisabled(email: string): Promise<boolean> {
  return (await getOrgAccess(email, SINGLE_ORG_ID))?.disabled === true;
}

/**
 * The profile that holds this email now, and whether it is disabled; null when
 * none does (never signed in, or deleted: deletion clears the email). `fresh`
 * skips the cache, which holds a miss for up to its TTL after a profile is created.
 */
export async function getAccount(email: string, opts: { fresh?: boolean } = {}): Promise<ProfileAccess | null> {
  return getOrgAccess(email, SINGLE_ORG_ID, opts);
}
