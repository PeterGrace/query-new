import type { McpServer } from '@modelcontextprotocol/sdk/server/mcp.js';
import { z } from 'zod';
import { runWithOrg } from '@/lib/db/org-context';
import {
  executeCommentOnPaper,
  executeEditPaper,
  executeListPapers,
  executeReadPaper,
  type PaperToolCtx,
} from '@/lib/agent/tools/paper';
import { generateChartSchema } from '@/lib/agent/tools/charts';
import { renderBlockSchema } from '@/lib/agent/tools/story';
import { paperEditOpSchema, type PaperEditOp } from '@/lib/paper/edit';
import { markdownToBlocks } from '@/lib/paper/markdown';
import { docFromUpdate, topLevelBlocks } from '@/lib/paper/ydoc';
import { createPaper, paperUrl } from '@/lib/paper/service';
import { loadOwnOrgPaper } from '@/lib/paper/access';
import { updatePaperMeta } from '@/lib/paper/sharing';
import { notifyPaper, PaperTooLargeError, readPaperState } from '@/lib/paper/sync';
import { setPaperLabelsByName } from '@/lib/paper/labels';
import { MAX_LABEL_NAME_LENGTH, MAX_LABELS_PER_TARGET } from '@/lib/labels/limits';
import { recordAuditEventBestEffort } from '@/lib/audit';
import { listRunConnections } from '@/lib/warehouse/run-connections';
import { LIST_CONNECTIONS_DESCRIPTION, listConnections } from './list-connections';
import type { ResolvedToken } from '../tokens';
import type { ClientInfo } from '../client-info';
import { recordInvocation, settleInvocation } from '../audit';
import { admitMcpCall } from '../rate-limit';
import { paperBlockKit, type Block } from '@/lib/paper/session-blocks';
import { loadSessionArtifacts, MAX_SESSION_RUNS } from './session-artifacts';

// MCP paper tools: list, read, create and edit papers as the token's owner,
// so a client (Claude, Cursor) can turn an analysis into a shareable doc. The
// caller is the author here, so edits apply directly unless they ask for
// suggestions; the web app's own agent always suggests.

// create_paper's content advertises the schemas insert_paper_block checks a
// block with, so tools/list shows clients the real shapes (a tile's delta is
// {value, unit}, not "+4%") and the SDK refuses a bad block before the handler
// runs. It emits the input side of their transforms: data as row objects or a
// run_sql {columns, rows}. create_paper's blocks and edit_paper's point at them
// rather than repeat them: each copy would add about 11 KB to tools/list.
// prepareBlocks checks all of them in full.
const blockFields = {
  sql: z.string().optional().describe('The read-only SQL whose result is exactly this block\'s rows, so people can refresh it in the paper.'),
  connection: z.string().optional().describe('With sql: the id of the connection it ran on, which Refresh re-runs it on. Required when the org has two or more; an id the org doesn\'t have is refused.'),
};
// content: text and blocks in reading order, so no anchor (a new paper has no
// blocks to anchor to). Strict, so a stray key (a block's on text, text's on a
// block) is refused rather than dropped. Discriminated on kind, text's optional,
// so a bad block's error names its field (content[3].chart.chart_type), not
// just the item as a plain union would.
const contentItemSchema = z
  .discriminatedUnion('kind', [
    z.strictObject({ kind: z.literal('markdown').optional(), markdown: z.string().min(1).max(200_000).describe('Text, GitHub-flavoured Markdown.') }),
    z.strictObject({ kind: z.literal('chart'), chart: generateChartSchema.describe('generate_chart fields.'), ...blockFields }),
    z.strictObject({ kind: z.literal('story'), story: renderBlockSchema.describe('A story block: kpis, table, callout or slide.'), ...blockFields }),
  ])
  .describe('Text, or a chart or story block from real data.');
const sameShape = (field: 'chart' | 'story') => z.record(z.string(), z.unknown()).describe(`Same shape as create_paper's content[].${field}.`);
// Described once, on the whole item: content's describe the fields.
const anyObject = z.record(z.string(), z.unknown());
const createBlockSchema = z
  .discriminatedUnion('kind', [
    z.object({ kind: z.literal('chart'), chart: anyObject, sql: z.string().optional(), connection: z.string().optional() }),
    z.object({ kind: z.literal('story'), story: anyObject, sql: z.string().optional(), connection: z.string().optional() }),
  ])
  .describe("Same shape as content's blocks.");
const editBlockFields = {
  ...blockFields,
  after_block_id: z.string().optional().describe('Insert after this block (ids from read_paper); default: the end.'),
  position: z.enum(['start', 'end']).optional().describe('Without after_block_id.'),
};
const editBlockSchema = z
  .discriminatedUnion('kind', [
    z.object({ kind: z.literal('chart'), chart: sameShape('chart'), ...editBlockFields }),
    z.object({ kind: z.literal('story'), story: sameShape('story'), ...editBlockFields }),
  ])
  .describe('A chart or story block from real data.');

const labelNames = z
  .array(z.string().min(1).max(MAX_LABEL_NAME_LENGTH))
  .max(MAX_LABELS_PER_TARGET)
  .describe(`Label names, from the org's shared labels (at most ${MAX_LABELS_PER_TARGET}); a name not in use yet creates the label.`);

type ToolText = { text: string; isError?: boolean };

function asText(result: unknown): ToolText {
  if (result && typeof result === 'object' && 'error' in result && typeof (result as { error: unknown }).error === 'string') {
    return { text: (result as { error: string }).error, isError: true };
  }
  return { text: JSON.stringify(result, null, 2) };
}

export const PAPER_TOOLS_INSTRUCTIONS = `Papers are shareable documents in query.new: Markdown text plus live charts and tables from the warehouse, edited by several people at once. Use create_paper to publish an analysis as a paper and share its link (from_session_id copies a run_analysis session's charts with their SQL; run_analysis itself makes no paper); read_paper / edit_paper to update one. Pass the SQL behind every chart so readers can refresh it, with the \`connection\` id from list_connections when the org has more than one.`;

export function registerPaperTools(server: McpServer, auth: ResolvedToken, baseUrl: string, client: ClientInfo): void {
  const kit = paperBlockKit({ userId: auth.userId, orgId: auth.orgId, author: auth.email, appUrl: baseUrl });
  const { ctx, checkBlocks, sessionBlocks, insertBlocks, insertContent } = kit;

  /** Rate limit and audit, as run_analysis has them; the body runs in the token's org. */
  async function guarded(toolName: string, body: () => Promise<ToolText>) {
    const startedAt = Date.now();
    let admission;
    try {
      admission = await admitMcpCall({ userId: auth.userId, tokenId: auth.tokenId, orgId: auth.orgId, toolName, client });
    } catch (err) {
      console.error(`[mcp] Could not reserve a slot for ${toolName}:`, err);
      return { content: [{ type: 'text' as const, text: 'The service could not record the request. Try again shortly.' }], isError: true };
    }
    if (!admission.allowed) {
      const message = admission.verdict.message!;
      await recordInvocation({ userId: auth.userId, tokenId: auth.tokenId, orgId: auth.orgId, toolName, ip: client.ip, userAgent: client.userAgent, outcome: 'rate_limited', errorMessage: message, durationMs: Date.now() - startedAt });
      return { content: [{ type: 'text' as const, text: message }], isError: true };
    }
    try {
      const result = await runWithOrg(auth.orgId, body);
      await settleInvocation(admission.auditId, auth.orgId, { outcome: result.isError ? 'error' : 'success', errorMessage: result.isError ? result.text : null, durationMs: Date.now() - startedAt });
      return { content: [{ type: 'text' as const, text: result.text }], isError: result.isError };
    } catch (err) {
      const message = err instanceof Error ? err.message : String(err);
      console.error(`[mcp] ${toolName} failed:`, err);
      await settleInvocation(admission.auditId, auth.orgId, { outcome: 'error', errorMessage: message, durationMs: Date.now() - startedAt });
      // A driver's message can name tables and constraints: the caller gets only the ones written for people.
      const text = err instanceof PaperTooLargeError ? err.message : `${toolName} failed unexpectedly. Try again shortly.`;
      return { content: [{ type: 'text' as const, text }], isError: true };
    }
  }

  /**
   * The top-level block ids an inserted block can anchor to, as read_paper
   * shows them ([#id]), less those this call's direct edits delete outright;
   * null when the paper's state is gone.
   */
  async function anchorIds(paper: { id: string; orgId: string }, edits: PaperEditOp[] | undefined): Promise<Set<string> | null> {
    const state = await readPaperState(paper.id, paper.orgId);
    if (!state) return null;
    const ids = new Set(topLevelBlocks(docFromUpdate(state.update)).map((b) => b.getAttribute('id')).filter((id): id is string => !!id));
    for (const op of edits ?? []) if (op.op === 'delete' && !op.find) ids.delete(op.block_id);
    return ids;
  }

  type Prepared = { blocks: Block[]; blockCtx: PaperToolCtx };

  /**
   * Every block checked before any is inserted, or the paper created: one bad
   * block refuses the call with each block's errors, indexed
   * (blocks[2].story.tiles[0].delta: …), rather than leave a half-built paper.
   * With `anchors`, each after_block_id must be one of them. Checked up front,
   * a block can still fail at insert time only if the paper outgrows its size
   * limit (PaperTooLargeError) or someone deletes its anchor meanwhile.
   */
  async function prepareBlocks(blocks: Block[], mode: 'direct' | 'suggest', anchors?: Set<string>, path = (i: number) => `blocks[${i}]`): Promise<Prepared | { error: string }> {
    const { errors, blockCtx } = await checkBlocks(blocks, mode, anchors, path);
    const all = errors.flat();
    return all.length ? { error: all.join('\n') } : { blocks, blockCtx };
  }

  server.registerTool(
    'list_papers',
    {
      title: 'List papers',
      description: 'List the papers (shared documents) you can open, newest first, with id, title, owner, sharing, labels, link and an excerpt. `query` searches titles, text and label names; `labels` keeps only papers carrying every label named.',
      inputSchema: { query: z.string().max(200).optional(), scope: z.enum(['all', 'mine', 'shared']).optional(), labels: z.array(z.string().min(1)).max(20).optional() },
      annotations: { readOnlyHint: true, destructiveHint: false, idempotentHint: true, openWorldHint: false },
    },
    async (args) => guarded('list_papers', async () => asText(await executeListPapers(args, ctx()))),
  );

  // The logic lives in list-connections.ts; it is registered here because `guarded` (rate limit, audit, org) is closed over by this function and the tool feeds the blocks' `connection`.
  server.registerTool(
    'list_connections',
    {
      title: 'List data connections',
      description: LIST_CONNECTIONS_DESCRIPTION,
      inputSchema: {},
      annotations: { readOnlyHint: true, destructiveHint: false, idempotentHint: true, openWorldHint: false },
    },
    async () => guarded('list_connections', async () => listConnections(auth.orgId)),
  );

  server.registerTool(
    'read_paper',
    {
      title: 'Read a paper',
      description: 'Read a paper as Markdown. Each top-level block starts with its id, [#id], which edit_paper takes. Pending suggestions show as {+added+} / {-removed-}; open comment threads are listed at the end.',
      inputSchema: { paper_id: z.string().uuid() },
      annotations: { readOnlyHint: true, destructiveHint: false, idempotentHint: true, openWorldHint: false },
    },
    async (args) => guarded('read_paper', async () => asText(await executeReadPaper(args, ctx()))),
  );

  server.registerTool(
    'create_paper',
    {
      title: 'Create a paper',
      description:
        'Publish an analysis as a paper: a document people can read, comment on and edit together, with charts and tables that refresh from the warehouse. Give the write-up as `content`: text and charts and story blocks in reading order, so each block sits beside its text; an item that fails is listed in content_errors with the after_block_id to retry it at (null: the start). (`markdown` then `blocks`, all after the text, still works.) Returns the paper\'s id and link to share; blocks_added counts every block, from_session_id\'s included (from_session.blocks). view_access: private (default; share it later), org (everyone in the org can view) or public (anyone with the link).',
      inputSchema: {
        title: z.string().min(1).max(200),
        markdown: z.string().max(200_000).optional().describe('The text, GitHub-flavoured Markdown.'),
        blocks: z.array(createBlockSchema).max(40).optional(),
        // 81: 40 blocks with text before, between and after them.
        content: z.array(contentItemSchema).min(1).max(81).optional().describe('The paper in reading order: { markdown } text and blocks, up to 40 blocks. Not with markdown or blocks.'),
        view_access: z.enum(['private', 'org', 'public']).optional(),
        org_can_edit: z.boolean().optional().describe('Let everyone in the org edit it too.'),
        labels: labelNames.optional(),
        from_session_id: z.string().uuid().optional().describe("A run_analysis Session ID: its charts and story blocks go in after the text (after all of content; before blocks). Those without known SQL are snapshots. Their SQL is copied in, so anyone the paper is shared with can read it."),
      },
      // Open world: view_access public publishes to anyone with the link.
      annotations: { readOnlyHint: false, destructiveHint: false, idempotentHint: false, openWorldHint: true },
    },
    async (args) =>
      guarded('create_paper', async () => {
        const content = args.content;
        if (content && (args.markdown !== undefined || args.blocks !== undefined)) return { text: 'No paper was created: give content alone, or markdown and blocks, not both.', isError: true };
        if (content) {
          // The cap markdown has, on all of content's text together.
          const textLength = content.reduce((n, item) => n + ('markdown' in item ? item.markdown.length : 0), 0);
          if (textLength > 200_000) return { text: `No paper was created: content's text is ${textLength} characters; at most 200000.`, isError: true };
        }
        const blockAt = (content ?? []).flatMap((item, i) => ('markdown' in item ? [] : [i]));
        if (blockAt.length > 40) return { text: `No paper was created: content has ${blockAt.length} blocks; at most 40.`, isError: true };
        const own = (content ? blockAt.map((i) => content[i] as Block) : args.blocks) ?? [];
        // Text that renders to no blocks (whitespace, comments) would only fail once the paper exists.
        const emptyText = (content ?? []).flatMap((item, i) => ('markdown' in item && markdownToBlocks(item.markdown).length === 0 ? [`content[${i}].markdown: renders to nothing (only whitespace, comments or link definitions); give it text or leave it out.`] : []));
        // The session's blocks, read and checked with the caller's before the paper exists: a session the caller can't use refuses the call.
        const session = args.from_session_id ? await loadSessionArtifacts(args.from_session_id, auth) : null;
        if (session && 'error' in session) return { text: `No paper was created: ${session.error}`, isError: true };
        const connections = own.some((b) => b.sql) || session?.artifacts.some((a) => a.query) ? await listRunConnections(auth.orgId).catch(() => null) : [];
        const checked = await checkBlocks(own, 'direct', undefined, (i) => (content ? `content[${blockAt[i]}]` : `blocks[${i}]`), connections);
        const ownErrors = checked.errors.flat();
        if (ownErrors.length || emptyText.length) {
          return { text: `No paper was created: fix these ${content ? 'items' : 'blocks'} and call again.\n${[...emptyText, ...ownErrors].join('\n')}`, isError: true };
        }
        // Within the 40-block cap, after the caller's blocks: the latest ones.
        const { kept, dropped, warnings } = session ? await sessionBlocks(session, connections, 40 - own.length) : { kept: [], dropped: 0, warnings: [] };
        if (session?.olderRunsLeftOut) warnings.unshift(`Only the newest ${MAX_SESSION_RUNS} analyses in the session were read; older ones were left out.`);
        if (session && !kept.length && !own.length && !args.markdown?.trim() && !content) {
          return { text: `No paper was created: nothing to build a paper from. The session's analyses saved no charts or story blocks that can go in a paper, and no markdown or content was given.${warnings.length ? `\n${warnings.join('\n')}` : ''}`, isError: true };
        }
        // content's first text, if it starts with some, is the paper's to begin with; the rest goes in after it.
        const first = content?.[0] && 'markdown' in content[0] ? content[0].markdown : undefined;
        const paper = await createPaper({ userId: auth.userId, orgId: auth.orgId, title: args.title, markdown: content ? first : args.markdown, viewAccess: args.view_access, editAccess: args.org_can_edit ? 'org' : 'private' });
        const fromSessionBlocks = kept.map((k) => k.block);
        let added;
        // Which of kept went in. One that didn't is a warning, not a content or block error: the client never had it, so it can't retry it.
        let inserted: typeof kept = [];
        const wentIn = (k: (typeof kept)[number], failed: { error?: string } | undefined) => {
          if (failed) warnings.push(`"${k.title}" was not inserted: ${failed.error ?? 'Not inserted.'}`);
          return !failed;
        };
        if (content) {
          // The session's blocks after all of content, each known by its place in the session (from_session[j]).
          const at = (i: number) => (i < content.length ? `content[${i}]` : `from_session[${kept[i - content.length].index}]`);
          const { blocksAdded, errors } = await insertContent(paper.id, [...content, ...fromSessionBlocks], first === undefined ? 0 : 1, checked.blockCtx, at);
          const failed = new Map(errors.map((e) => [e.at, e]));
          inserted = kept.filter((k, j) => wentIn(k, failed.get(at(content.length + j))));
          const contentErrors = errors.filter((e) => !e.at.startsWith('from_session['));
          added = { blocks_added: blocksAdded, ...(contentErrors.length && { content_errors: contentErrors }) };
        } else {
          // The session's blocks after the markdown, the caller's after them.
          const blocks = await insertBlocks(paper.id, { blocks: [...fromSessionBlocks, ...own], blockCtx: checked.blockCtx }, (i) => (i < kept.length ? `from_session[${kept[i].index}]` : `blocks[${i - kept.length}]`));
          inserted = kept.filter((k, j) => wentIn(k, blocks[j]?.ok === false ? blocks[j] : undefined));
          const failed = blocks.slice(kept.length).filter((b) => b && b.ok === false);
          added = { blocks_added: inserted.length + blocks.length - kept.length - failed.length, ...(failed.length && { block_errors: failed }) };
        }
        // After the inserts, so it records the blocks the session gave.
        await recordAuditEventBestEffort({ orgId: auth.orgId, actorEmail: auth.email, action: 'paper.create', target: paper.id, metadata: { via: 'mcp', viewAccess: paper.viewAccess, ...(session && { fromSessionId: args.from_session_id, sessionBlocks: inserted.length }) } });
        const fromSession = session && {
          from_session: {
            blocks: inserted.length,
            refreshable: inserted.filter((k) => k.block.sql).length,
            snapshot_only: inserted.filter((k) => !k.block.sql).map((k) => k.title),
            ...(dropped && { dropped }),
            ...(warnings.length && { warnings }),
          },
        };
        const labelled = args.labels?.length ? await setPaperLabelsByName(paper.id, args.labels, { id: auth.userId, email: auth.email }, auth.orgId) : null;
        return {
          text: JSON.stringify({
            id: paper.id, title: paper.title, url: paperUrl(baseUrl, paper.id), view_access: paper.viewAccess, ...added, ...fromSession,
            ...(labelled && ('error' in labelled ? { label_error: labelled.error } : { labels: labelled.labels.map((l) => l.name) })),
          }, null, 2),
        };
      }),
  );

  server.registerTool(
    'edit_paper',
    {
      title: 'Edit a paper',
      description: `Edit a paper you can edit. Text ops, applied in order:
- insert: { op, markdown, after_block_id? | position? ('start'|'end') }
- replace: { op, find, replace, block_id? }: exact text within one paragraph (read_paper first)
- delete: { op, block_id, find? }: a block, or only the text \`find\` in it
\`blocks\` adds charts and story blocks (after_block_id? | position?). Changes apply directly and appear live for everyone with the paper open; pass as_suggestions: true to propose them for the authors to accept instead. Can also set the title, sharing and labels (\`labels\` replaces the paper's labels; [] clears them; like the title and sharing, it applies directly even with as_suggestions), and leave a comment (comment: { quote, body } or { thread_id, body }).`,
      inputSchema: {
        paper_id: z.string().uuid(),
        edits: z.array(paperEditOpSchema).max(50).optional(),
        blocks: z.array(editBlockSchema).max(40).optional(),
        as_suggestions: z.boolean().optional(),
        title: z.string().min(1).max(200).optional(),
        view_access: z.enum(['private', 'org', 'public']).optional().describe('Owner only.'),
        labels: labelNames.optional(),
        comment: z.object({ body: z.string().min(1), quote: z.string().optional(), thread_id: z.string().uuid().optional() }).optional(),
      },
      annotations: { readOnlyHint: false, destructiveHint: true, idempotentHint: false, openWorldHint: true },
    },
    async (args) =>
      guarded('edit_paper', async () => {
        const mode = args.as_suggestions ? 'suggest' : 'direct';
        const loaded = await loadOwnOrgPaper(args.paper_id, { id: auth.userId }, auth.orgId);
        if (!loaded) return { text: `Paper ${args.paper_id} not found, or you can't open it.`, isError: true };
        // Before anything commits, so a refusal leaves the paper as it was.
        if ((args.labels || args.blocks?.length) && !loaded.access.canEdit) return { text: `You can view this paper but not edit it, so you can't ${args.labels ? 'change its labels' : 'add blocks to it'}.`, isError: true };
        // Before the rename, relabel and text edits too, so a bad block changes nothing.
        const anchors = args.blocks?.some((b) => b.after_block_id) ? await anchorIds(loaded.paper, mode === 'direct' ? args.edits : undefined) : undefined;
        if (anchors === null) return { text: `Paper ${args.paper_id} not found, or you can't open it.`, isError: true };
        const prepared = args.blocks?.length ? await prepareBlocks(args.blocks, mode, anchors) : null;
        if (prepared && 'error' in prepared) return { text: `Nothing was changed: fix these blocks and call again.\n${prepared.error}`, isError: true };
        const out: Record<string, unknown> = { id: loaded.paper.id, url: paperUrl(baseUrl, loaded.paper.id), mode };
        if (args.title || args.view_access) {
          const r = await updatePaperMeta(loaded, auth.orgId, { email: auth.email }, { title: args.title, view_access: args.view_access }, 'mcp');
          if (!r.ok) return { text: r.error, isError: true };
          out.updated = { ...(args.title && { title: r.paper.title }), ...(args.view_access && { view_access: r.paper.viewAccess }) };
        }
        if (args.labels) {
          const r = await setPaperLabelsByName(loaded.paper.id, args.labels, { id: auth.userId, email: auth.email }, auth.orgId);
          if ('error' in r) return { text: out.updated ? JSON.stringify({ ...out, error: r.error }, null, 2) : r.error, isError: true };
          out.labels = r.labels.map((l) => l.name);
          await notifyPaper({ paperId: loaded.paper.id, kind: 'meta' });
        }
        if (args.edits?.length) {
          const r = (await executeEditPaper({ paper_id: loaded.paper.id, edits: args.edits }, ctx(mode))) as { results?: unknown; error?: string };
          // A rename, re-share or relabel above is already committed: say so with the failure.
          if (r.error) return { text: out.updated || out.labels ? JSON.stringify({ ...out, error: r.error }, null, 2) : r.error, isError: true };
          out.edits = r.results;
        }
        if (prepared) out.blocks = await insertBlocks(loaded.paper.id, prepared);
        if (args.comment) out.comment = await executeCommentOnPaper({ paper_id: loaded.paper.id, ...args.comment }, ctx());
        return { text: JSON.stringify(out, null, 2) };
      }),
  );

}
