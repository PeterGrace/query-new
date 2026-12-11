import { z } from 'zod';
import { recordRunAuditEvent } from '@/lib/audit';
import { PaperTooLargeError } from '@/lib/paper/sync';
import { linkTo, userEmail, type PaperToolCtx } from './paper';

const saveSchema = z.object({ title: z.string().optional(), markdown: z.string().optional(), focus: z.string().max(500).optional() });

/**
 * save_chat_as_paper: the chat's own session as a private paper, built as the
 * web app's "Create paper" builds it (src/lib/paper/from-session.ts): query
 * drafts its text in the paper's chat unless the model passes its own. Acts on
 * the run's session only: there is no session_id to name, so a prompt-injected
 * conversation can't publish another one.
 */
export async function executeSaveChatAsPaper(input: unknown, ctx: PaperToolCtx) {
  if (!ctx.userId || !ctx.orgId) return { error: 'Paper tools need a signed-in user.' };
  if (!ctx.sessionId || ctx.paperId) return { error: "This turns a plain chat into a paper; it isn't available here." };
  const args = saveSchema.parse(input);
  const email = await userEmail(ctx.userId);
  // Loaded here, not at the top: keeps the run-analysis and warehouse modules out of the connectors' import graph.
  const { createPaperFromSession } = await import('@/lib/paper/from-session');
  let made;
  try {
    made = await createPaperFromSession({
      sessionId: ctx.sessionId,
      userId: ctx.userId,
      orgId: ctx.orgId,
      email,
      title: args.title,
      markdown: args.markdown,
      appUrl: ctx.appUrl,
      draft: { ...(args.focus?.trim() && { focus: args.focus }) },
    });
  } catch (err) {
    if (err instanceof PaperTooLargeError) return { error: err.message };
    throw err;
  }
  if (!made.ok) return { error: made.error };
  await recordRunAuditEvent({ userId: ctx.userId, actingUserId: ctx.actingUserId }, {
    orgId: ctx.orgId,
    action: 'paper.create',
    target: made.paper.id,
    metadata: { via: 'agent', viewAccess: made.paper.viewAccess, fromSessionId: ctx.sessionId, sessionBlocks: made.blocks },
  });
  return {
    id: made.paper.id,
    title: made.paper.title,
    url: linkTo(ctx, made.paper.id),
    view_access: made.paper.viewAccess,
    blocks_added: made.blocks,
    refreshable: made.refreshable,
    ...(made.draftRunId && { drafting: 'query is writing the text in the paper now, as suggestions; the user can watch it there.' }),
    ...(made.snapshotOnly.length && { snapshot_only: made.snapshotOnly }),
    ...(made.warnings.length && { warnings: made.warnings }),
  };
}
