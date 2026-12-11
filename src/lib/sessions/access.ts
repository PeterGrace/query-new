import { and, eq } from 'drizzle-orm';
import { db } from '@/lib/db';
import { papers, sessionMembers, sessions } from '@/lib/db/schema';
import { resolveRole, type Role } from '@/lib/access/org-edit';
import type { EditAccess, SessionViewAccess } from '@/lib/access/visibility';
import { getOrgSection } from '@/lib/org-config/current';
import { decidePaperAccess, paperMemberRole, sessionViewAccessFor } from '@/lib/paper/access';

export interface SessionAccess {
  ownerId: string;
  /** 'org': every member of the org may view (src/lib/access/visibility.ts). */
  viewAccess: SessionViewAccess;
  /** 'org': every member of the org may edit (src/lib/access/org-edit.ts). */
  editAccess: EditAccess;
  title: string | null;
  /** null when the user has no grant; callers decide what that means. */
  role: Role | null;
  /**
   * Whether the user may open the session read-only: any role, view 'org', or org.settings.sessionsDefaultVisibility 'org' (any signed-in
   * user may view). Viewing never implies a role: routes that act on the
   * session still check role.
   */
  canView: boolean;
}

/**
 * Whether the user may run their own SQL through POST /api/download/query: any
 * role, or view 'org'. Not canView: a non-member who can only view under
 * sessionsDefaultVisibility 'org' may read the session but not query from it.
 */
export function canDownloadQueries(access: Pick<SessionAccess, 'role' | 'viewAccess'>): boolean {
  return access.role !== null || access.viewAccess === 'org';
}

/** org.settings.sessionsDefaultVisibility; 'private' while no org config is saved. */
export async function getSessionsDefaultVisibility(orgId: string): Promise<'private' | 'org'> {
  return (await getOrgSection(orgId, 'org'))?.settings.sessionsDefaultVisibility ?? 'private';
}

/**
 * The user's role on a chat session: owner, explicit membership, or the
 * org-wide edit flag (src/lib/access/org-edit.ts), and whether they may view
 * it. Returns null when the session does not exist or is in another org.
 *
 * A paper's session takes the paper's grants (decidePaperAccess), not its own
 * or sessionsDefaultVisibility: its chat and artifacts are the paper's, and a
 * stale uninvited member row must not outlive the paper going private.
 */
export async function getSessionAccess(
  sessionId: string,
  userId: string,
  orgId: string,
): Promise<SessionAccess | null> {
  const [session] = await db
    .select({
      userId: sessions.userId,
      viewAccess: sessions.viewAccess,
      editAccess: sessions.editAccess,
      title: sessions.title,
      paperUserId: papers.userId,
      paperViewAccess: papers.viewAccess,
      paperEditAccess: papers.editAccess,
    })
    .from(sessions)
    .leftJoin(papers, and(eq(papers.sessionId, sessions.id), eq(papers.orgId, orgId)))
    .where(and(eq(sessions.id, sessionId), eq(sessions.orgId, orgId)));
  if (!session) return null;

  if (session.paperUserId && session.paperViewAccess && session.paperEditAccess) {
    const paper = { userId: session.paperUserId, viewAccess: session.paperViewAccess, editAccess: session.paperEditAccess };
    const memberRole = paper.userId !== userId ? await paperMemberRole(sessionId, userId) : null;
    const { role, canView } = decidePaperAccess(paper, userId, memberRole);
    return {
      ownerId: session.userId,
      viewAccess: sessionViewAccessFor(paper.viewAccess),
      editAccess: paper.editAccess,
      title: session.title,
      role,
      canView,
    };
  }

  let memberRole: string | null = null;
  if (session.userId !== userId) {
    const [member] = await db
      .select({ role: sessionMembers.role })
      .from(sessionMembers)
      .where(and(eq(sessionMembers.sessionId, sessionId), eq(sessionMembers.userId, userId)));
    memberRole = member?.role ?? null;
  }

  const role = resolveRole({ ownerId: session.userId, editAccess: session.editAccess, memberRole }, userId);
  return {
    ownerId: session.userId,
    viewAccess: session.viewAccess,
    editAccess: session.editAccess,
    title: session.title,
    role,
    // Config is read only for a non-member, so a broken org section can't lock
    // members out; for a non-member it fails the request (closed).
    canView: role !== null || session.viewAccess === 'org' || (await getSessionsDefaultVisibility(orgId)) === 'org',
  };
}
