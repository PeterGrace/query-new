import { db } from '@/lib/db';
import { dashboards, papers, sessionMembers, sessions, workflows } from '@/lib/db/schema';
import { and, eq } from 'drizzle-orm';
import { decideDashboardAccess } from '@/lib/access/org-edit';
import { getWorkflowRole } from '@/lib/agent/tools/workflow-app';
import { decidePaperAccess, paperMemberRole } from '@/lib/paper/access';

export interface RunTargetDenial {
  error: string;
  status: 403 | 404;
}

/**
 * POST /api/chat takes dashboardId and workflowId straight from the request
 * body and hands them to the run: a dashboard run loads that dashboard's state
 * into the prompt and gets its widget mutators, a workflow run gets the
 * workflow's system prompt and tool list. The session membership check does
 * not cover either, so both are checked here with the rules the REST routes
 * apply: a dashboard is edited by its owner, or by anyone when the owner shared
 * it with everyone (src/lib/access/org-edit.ts), and a workflow runs
 * for anyone getWorkflowRole gives a role: its members, and everyone signed in
 * from the org unless the app is private (src/lib/workflow-app/visibility.ts).
 *
 * A session already bound to the workflow is the exception: its owner chose
 * the workflow, and the collaborators they invited are not workflow members,
 * so they run on the session owner's role. Only collaborators the owner (or a
 * member) invited by name count: an org-wide editor ("Everyone in <org>") or a
 * user auto-joined to a public session doesn't, so sharing a private app's
 * session widely never opens the app's agent to everyone. The owner's role is
 * read now, not when the session was bound: once the app goes private, a former
 * viewer's session (and everyone they invited to it) can no longer run its
 * agent. The caller's session membership is checked by the route, not here.
 *
 * Returns null when the user may run against every target given. A target in
 * another org is not found.
 */
export async function checkRunTargetAccess(
  target: { dashboardId?: string; workflowId?: string; paperId?: string; sessionId?: string },
  userId: string,
  orgId: string,
): Promise<RunTargetDenial | null> {
  if (target.dashboardId) {
    const [dashboard] = await db
      .select({ userId: dashboards.userId, viewAccess: dashboards.viewAccess, editAccess: dashboards.editAccess })
      .from(dashboards)
      .where(and(eq(dashboards.id, target.dashboardId), eq(dashboards.orgId, orgId)));

    if (!dashboard) return { error: 'Dashboard not found', status: 404 };
    if (!decideDashboardAccess(dashboard, userId).canEdit) return { error: 'Forbidden', status: 403 };
  }

  if (target.workflowId) {
    const [workflow] = await db
      .select({ id: workflows.id })
      .from(workflows)
      .where(and(eq(workflows.id, target.workflowId), eq(workflows.orgId, orgId)));

    if (!workflow) return { error: 'Workflow not found', status: 404 };
    if (!(await getWorkflowRole(target.workflowId, userId, orgId))) {
      const sessionOwnerId = await getBoundSessionOwner(target.sessionId, target.workflowId, orgId);
      if (
        !sessionOwnerId ||
        sessionOwnerId === userId ||
        !(await isInvitedMember(target.sessionId!, userId)) ||
        !(await getWorkflowRole(target.workflowId, sessionOwnerId, orgId))
      ) {
        return { error: 'Forbidden', status: 403 };
      }
    }
  }

  // A paper run edits that paper (as suggestions) and runs in its session: its
  // editors may start one, and only from the paper's own session. A post to a
  // paper's session without paperId gets the same check: otherwise the chat
  // route's org auto-join would make any org member a session editor, which
  // is a paper editor.
  const paperColumns = { userId: papers.userId, viewAccess: papers.viewAccess, editAccess: papers.editAccess, sessionId: papers.sessionId };
  const [paper] = target.paperId
    ? await db.select(paperColumns).from(papers).where(and(eq(papers.id, target.paperId), eq(papers.orgId, orgId)))
    : target.sessionId
      ? await db.select(paperColumns).from(papers).where(and(eq(papers.sessionId, target.sessionId), eq(papers.orgId, orgId)))
      : [];
  if (target.paperId && !paper) return { error: 'Paper not found', status: 404 };
  if (paper) {
    if (target.sessionId !== paper.sessionId) return { error: 'Forbidden', status: 403 };
    if (!decidePaperAccess(paper, userId, await paperMemberRole(paper.sessionId, userId)).canEdit) return { error: 'Forbidden', status: 403 };
  }

  return null;
}

/** The owner of the session when it is bound to the workflow, else null. */
async function getBoundSessionOwner(
  sessionId: string | undefined,
  workflowId: string,
  orgId: string,
): Promise<string | null> {
  if (!sessionId) return null;
  const [session] = await db
    .select({ userId: sessions.userId, workflowId: sessions.workflowId })
    .from(sessions)
    .where(and(eq(sessions.id, sessionId), eq(sessions.orgId, orgId)));
  return session?.workflowId === workflowId ? session.userId : null;
}

/** Whether `userId` was invited to the session by name (a member row with an inviter). */
async function isInvitedMember(sessionId: string, userId: string): Promise<boolean> {
  const [member] = await db
    .select({ invitedBy: sessionMembers.invitedBy })
    .from(sessionMembers)
    .where(and(eq(sessionMembers.sessionId, sessionId), eq(sessionMembers.userId, userId)));
  // Public sessions auto-join users without an inviter (src/app/api/chat/route.ts).
  return member?.invitedBy != null;
}
