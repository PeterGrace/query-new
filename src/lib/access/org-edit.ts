/**
 * Org-wide edit sharing: an owner who shares with "Everyone at <org>" lets
 * every signed-in user edit. Sign-in is already restricted to the org's email
 * domains and providers (getAuthSettings, src/lib/auth/config.ts), so
 * "everyone" means every user of this install.
 *
 * It is stored as `edit_access = 'org'` on the shared resource, never as a
 * member row (src/lib/access/visibility.ts), and is read at check time, so turning it off revokes access
 * immediately. A new shareable feature adopts it by adding that column, routing
 * invites through parseInviteEmail, and deciding roles with resolveRole.
 */

/**
 * user_id of the synthetic participant a session's members list carries while
 * the org flag is on, so the participant UI can show and revoke it.
 */
export const ORG_MEMBER_ID = '*';

export type InviteTarget =
  | { kind: 'org' }
  | { kind: 'user'; email: string }
  | { kind: 'invalid'; error: string };

/**
 * Classify an invite's email. `*@<domain>` (any case, padded) for one of the
 * org's sign-in domains is the org-wide share, the form users typed before the
 * "Everyone" option existed; any other address containing `*` is rejected
 * rather than stored as a literal profile that grants nobody anything.
 */
export function parseInviteEmail(raw: unknown, orgDomains: readonly string[]): InviteTarget {
  if (typeof raw !== 'string' || !raw.trim()) return { kind: 'invalid', error: 'Email is required' };
  const email = raw.trim();
  const lower = email.toLowerCase();
  if (orgDomains.some((domain) => lower === `*@${domain.toLowerCase()}`)) return { kind: 'org' };
  if (email.includes('*')) {
    return { kind: 'invalid', error: 'Wildcard addresses cannot be invited; share with everyone instead' };
  }
  return { kind: 'user', email };
}

export type Role = 'owner' | 'editor' | 'viewer';

/**
 * A user's role on a resource: the owner, then an explicit editor membership
 * or the org-wide edit flag, then any other membership, then `fallback` (what
 * the resource grants a signed-in non-member). Sessions pass none: viewing one
 * without a role is SessionAccess.canView (src/lib/sessions/access.ts).
 */
export function resolveRole(
  { ownerId, editAccess, memberRole }: { ownerId: string; editAccess: string; memberRole?: string | null },
  userId: string,
  fallback: Role | null = null,
): Role | null {
  if (ownerId === userId) return 'owner';
  if (memberRole === 'owner') return 'owner';
  // edit 'org' grants every signed-in user of this install: sign-in is what
  // limits "everyone" to the org.
  if (memberRole === 'editor' || editAccess === 'org') return 'editor';
  if (memberRole === 'viewer') return 'viewer';
  return fallback;
}

export const canEditRole = (role: Role | null) => role === 'owner' || role === 'editor';

export interface DashboardAccess {
  isOwner: boolean;
  canEdit: boolean;
  canView: boolean;
}

/**
 * Dashboards have no members table: the owner manages, edit 'org' lets every
 * signed-in user edit, view 'org' lets them view, and view 'public' lets
 * everyone view. `userId` is null for a signed-out viewer and for one from
 * another org, so neither gets the org's grants.
 */
export function decideDashboardAccess(
  d: { userId: string; viewAccess: string; editAccess: string },
  userId: string | null | undefined,
): DashboardAccess {
  const isOwner = !!userId && d.userId === userId;
  const canEdit = isOwner || (!!userId && d.editAccess === 'org');
  const canView = canEdit || d.viewAccess === 'public' || (!!userId && d.viewAccess === 'org');
  return { isOwner, canEdit, canView };
}
