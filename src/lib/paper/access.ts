import { and, eq, sql } from 'drizzle-orm';
import { db } from '@/lib/db';
import { runCrossOrg } from '@/lib/db/org-context';
import { papers, sessionMembers } from '@/lib/db/schema';
import { orgActiveCondition } from '@/lib/orgs/status';
import { resolveRole, type Role } from '@/lib/access/org-edit';
import type { SessionViewAccess } from '@/lib/access/visibility';
import { isUuid } from './ids';

/** A paper's row without its document: ydoc_state is read only by sync, and content_text only as far as an excerpt shows. */
export type PaperRow = Omit<typeof papers.$inferSelect, 'ydocState'>;

/**
 * The columns every paper request reads (access, the page's metadata, the
 * list). Not ydoc_state, and a prefix of content_text: both grow with the
 * document, and a /sync batch every 30 ms only needs to know who may edit.
 */
export const paperRowColumns = {
  id: papers.id,
  orgId: papers.orgId,
  userId: papers.userId,
  sessionId: papers.sessionId,
  title: papers.title,
  icon: papers.icon,
  viewAccess: papers.viewAccess,
  editAccess: papers.editAccess,
  stateSeq: papers.stateSeq,
  contentText: sql<string>`left(${papers.contentText}, 1000)`,
  lastEditedBy: papers.lastEditedBy,
  createdAt: papers.createdAt,
  updatedAt: papers.updatedAt,
};

export interface PaperAccess {
  role: Role | null;
  isOwner: boolean;
  canView: boolean;
  /** Edit the document, run the agent, upload images. */
  canEdit: boolean;
  /** Start and reply to threads: anyone signed in to the paper's org who can view it. */
  canComment: boolean;
  /** Only the owner changes sharing or deletes. */
  canManage: boolean;
}

/**
 * A paper's grants, as a dashboard's (decideDashboardAccess) plus named
 * collaborators: its session's members. `userId` is null for a signed-out
 * viewer and for one from another org, so neither gets the org's grants; a
 * public paper is still readable by them.
 */
export function decidePaperAccess(
  paper: Pick<PaperRow, 'userId' | 'viewAccess' | 'editAccess'>,
  userId: string | null | undefined,
  memberRole: string | null = null,
): PaperAccess {
  const role = userId
    ? resolveRole({ ownerId: paper.userId, editAccess: paper.editAccess, memberRole }, userId, paper.viewAccess === 'org' || paper.viewAccess === 'public' ? 'viewer' : null)
    : null;
  const isOwner = role === 'owner';
  const canEdit = role === 'owner' || role === 'editor';
  const canView = role !== null || paper.viewAccess === 'public';
  return { role, isOwner, canView, canEdit, canComment: !!userId && role !== null, canManage: isOwner };
}

/** The session view access a paper's view access implies: its chat follows the paper. */
export function sessionViewAccessFor(viewAccess: string): SessionViewAccess {
  return viewAccess === 'private' ? 'private' : 'org';
}

/**
 * A named collaborator's role on the paper's session. Only rows someone
 * invited count: builds without the isPaperSession guard (older pods, other
 * previews on the same database, a rollback) auto-join org members who post
 * in the session as editors, with no inviter.
 */
export async function paperMemberRole(sessionId: string, userId: string): Promise<string | null> {
  const [member] = await db
    .select({ role: sessionMembers.role, invitedBy: sessionMembers.invitedBy })
    .from(sessionMembers)
    .where(and(eq(sessionMembers.sessionId, sessionId), eq(sessionMembers.userId, userId)));
  return member?.invitedBy ? member.role : null;
}

export interface LoadedPaper {
  paper: PaperRow;
  access: PaperAccess;
  /** The viewer is signed in to another org (or signed out): read-only, public papers only. */
  foreign: boolean;
}

/**
 * The paper and the caller's access, or null when it doesn't exist for them.
 * A public paper opens from its link in any org (the link is the grant), like
 * a public dashboard; anything else is only found in the caller's org.
 */
export async function loadPaperAccess(
  paperId: string,
  user: { id: string } | null,
  orgId: string | null,
): Promise<LoadedPaper | null> {
  if (!isUuid(paperId)) return null;
  // org-scope: a public paper of an active org opens from its link in any org; checked against the caller's org below.
  const [paper] = await runCrossOrg('public paper link', () =>
    db.select(paperRowColumns).from(papers).where(and(eq(papers.id, paperId), orgActiveCondition(papers.orgId))),
  );
  if (!paper) return null;
  const foreign = !user || orgId === null || paper.orgId !== orgId;
  if (foreign && paper.viewAccess !== 'public') return null;
  const userId = foreign ? null : user!.id;
  const memberRole = userId ? await paperMemberRole(paper.sessionId, userId) : null;
  const access = decidePaperAccess(paper, userId, memberRole);
  if (!access.canView) return null;
  return { paper, access, foreign };
}

/** Whether the session is a paper's chat (its members are the paper's collaborators). */
export async function isPaperSession(sessionId: string, orgId: string): Promise<boolean> {
  const [row] = await db.select({ id: papers.id }).from(papers).where(and(eq(papers.sessionId, sessionId), eq(papers.orgId, orgId))).limit(1);
  return !!row;
}

/** For routes that only act in the caller's own org (sync, comments, the agent). */
export async function loadOwnOrgPaper(paperId: string, user: { id: string }, orgId: string): Promise<LoadedPaper | null> {
  const loaded = await loadPaperAccess(paperId, user, orgId);
  return loaded && !loaded.foreign ? loaded : null;
}
