import { executeEditPaper, executeInsertPaperBlock, preparePaperBlock, type PaperToolCtx } from '@/lib/agent/tools/paper';
import { generateChartInput } from '@/lib/agent/tools/charts';
import { renderBlockInput } from '@/lib/agent/tools/story';
import { QUERY_DEFAULT_LIMIT } from '@/lib/agent/tools/snowflake';
import type { StoryBlock } from '@/lib/story/types';
import type { ChartConfig } from '@/types';
import { listRunConnections, type RunConnection } from '@/lib/warehouse/run-connections';
import { isTrailingParagraph } from './edit';
import { docFromUpdate, topLevelBlocks } from './ydoc';
import { PaperTooLargeError, readPaperState } from './sync';
import type { SessionArtifact } from '@/lib/mcp-server/tools/session-artifacts';

// Building a paper's blocks from a session's charts, shared by MCP create_paper
// (from_session_id) and the web app's "chat to paper" (from-session.ts), so both
// check and insert a block the same way.

type BlockBase = { sql?: string; connection?: string; after_block_id?: string; position?: 'start' | 'end' };
export type Block = ({ kind: 'chart'; chart: unknown } & BlockBase) | ({ kind: 'story'; story: unknown } & BlockBase);
/** Text in a paper's content; the other items are blocks. */
export type TextItem = { kind?: 'markdown'; markdown: string };

/** A session artifact as a block to check and insert, or why it goes in without its SQL. */
export type SessionBlock = { block: Block; title: string; messageId: string | null; warning?: string };

/**
 * A chart or story block a run's reply saved, as a new block's input: back to
 * the shape insert_paper_block takes, so it gets every check one does. A chart
 * keeps its SQL on the connection it ran on (null: the org's default), so
 * Refresh re-runs it there; one whose connection is gone, or whose org's
 * connections can't be read, goes in as a snapshot. Story blocks never have SQL
 * (run-outputs.ts).
 *
 * So does one run at a row limit other than QUERY_DEFAULT_LIMIT: the insert
 * path stores no queryParams, and Refresh (blocks/run/route.ts) re-runs at
 * QUERY_DEFAULT_LIMIT, so its rows would change (a limit-2000 chart cut to
 * 500, a limit-10 one grown).
 */
export function sessionBlock(a: SessionArtifact & { data: unknown }, connections: RunConnection[] | null): SessionBlock {
  // JSON null or a scalar is a malformed row too: the checks refuse it.
  const data = (a.data && typeof a.data === 'object' ? a.data : {}) as { title?: string; headline?: string; kind?: string };
  const title = data.title ?? data.headline ?? a.title ?? (a.type === 'chart' ? 'chart' : `${data.kind ?? 'story'} block`);
  const messageId = a.messageId;
  // A row too malformed to map (an older shape) goes to the checks as it is, which refuse it.
  const input = (map: () => unknown) => {
    try {
      return map();
    } catch {
      return a.data;
    }
  };
  const block: Block = a.type === 'chart' ? { kind: 'chart', chart: input(() => generateChartInput(a.data as ChartConfig)) } : { kind: 'story', story: input(() => renderBlockInput(a.data as StoryBlock)) };
  if (!a.query) return { block, title, messageId };
  const limit = a.queryParams?.limit;
  if (limit !== undefined && limit !== QUERY_DEFAULT_LIMIT) return { block, title, messageId, warning: `"${title}" is a snapshot: its SQL ran with a ${limit}-row limit and Refresh runs at ${QUERY_DEFAULT_LIMIT}, which would change its rows.` };
  if (!connections) return { block, title, messageId, warning: `"${title}" is a snapshot: the org's connections could not be read, so its SQL can't keep its connection.` };
  const connection = a.connectionId ?? connections.find((c) => c.default)?.id;
  if (connection !== undefined && !connections.some((c) => c.id === connection)) return { block, title, messageId, warning: `"${title}" is a snapshot: its connection "${connection}" no longer exists, so its SQL can't be refreshed.` };
  return { block: { ...block, sql: a.query, ...(connection !== undefined && { connection }) }, title, messageId };
}

/** Why a block's SQL can't keep the connection it names; undefined when it can (preparePaperBlock then checks the rest). */
function connectionRefusal(block: Block, connections: RunConnection[] | null): string | undefined {
  if (!block.sql) return undefined;
  if (!connections) return "connection: the org's connections could not be read, so the block's SQL can't keep its connection. Try again shortly.";
  // Refused even with one connection: the client may have run the SQL somewhere else, and Refresh would replace its rows with the default's.
  if (block.connection !== undefined && !connections.some((c) => c.id === block.connection)) {
    return connections.length ? `connection: no connection "${block.connection}". Use one of: ${connections.map((c) => c.id).join(', ')}` : `connection: no connection "${block.connection}"; this org has none to name, so leave it out`;
  }
  return undefined;
}

/** Why an insert that threw failed: the paper's size limit in its own words, anything else logged and answered generically. */
function thrownInsert(err: unknown, what: string): string {
  if (err instanceof PaperTooLargeError) return err.message;
  console.error(`[paper] Could not insert ${what}:`, err);
  return 'Not inserted: something went wrong. Try again shortly.';
}

type InsertResult = { blockIds?: string[]; ok?: boolean; error?: string } | undefined;

export interface BlockScope {
  userId: string;
  orgId: string;
  /** Shown on suggestions; the caller is the author here, so edits apply directly. */
  author?: string;
  /** The host the request came from, for links. */
  appUrl?: string;
  /** Ends an insert error when its place is unknown, after the retry's: MCP clients are told to read_paper. */
  lostAnchorHint?: string;
}

/** The checks and inserts for one caller's paper blocks, acting in their org. */
export function paperBlockKit(scope: BlockScope) {
  const ctx = (mode: 'direct' | 'suggest' = 'direct'): PaperToolCtx => ({ userId: scope.userId, orgId: scope.orgId, mode, author: scope.author, appUrl: scope.appUrl });

  /**
   * Every block's checks, each block's errors apart (none: it passed), so a
   * caller can refuse some blocks and skip others. With `anchors`, each
   * after_block_id must be one of them. `connections`: the org's, already read
   * (null: they couldn't be); undefined reads them when a block has SQL.
   */
  async function checkBlocks(blocks: Block[], mode: 'direct' | 'suggest', anchors: Set<string> | undefined, path: (i: number) => string, connections?: RunConnection[] | null) {
    // The org's connections, so a SQL block records the one it ran on and Refresh re-runs it there, not on the default.
    if (connections === undefined) connections = blocks.some((b) => b.sql) ? await listRunConnections(scope.orgId).catch(() => null) : [];
    const blockCtx: PaperToolCtx = { ...ctx(mode), connectionId: connections?.find((c) => c.default)?.id, connections: { list: connections ?? [], multi: (connections?.length ?? 0) > 1 } };
    const errors = blocks.map((block, i) => {
      const at = `${path(i)}.`;
      const out: string[] = [];
      if (anchors && block.after_block_id && !anchors.has(block.after_block_id)) out.push(`${at}after_block_id: no block "${block.after_block_id}" in this paper; read_paper lists the ids.`);
      const refusal = connectionRefusal(block, connections);
      if (refusal) out.push(at + refusal);
      // Refused SQL still gets the payload checked, so one round reports everything; the SQL's own checks need the connection.
      const sql = refusal ? {} : { sql: block.sql, connection: block.connection };
      const prepared = preparePaperBlock({ kind: block.kind, chart: block.kind === 'chart' ? block.chart : undefined, story: block.kind === 'story' ? block.story : undefined, ...sql }, blockCtx, at);
      if ('error' in prepared) out.push(prepared.error);
      return out;
    });
    return { errors, blockCtx };
  }

  /**
   * The session's blocks that go in, at most `room`, in reading order: checked
   * newest first, stopping once room is filled, so a long session's older
   * blocks are never read or parsed (`dropped` counts them): their data is
   * loaded in newest-first batches of the room still left. A chart whose SQL or
   * connection fails a check goes in as a snapshot; one whose payload fails is
   * left out. Each with a warning, not a refusal: the caller didn't write
   * them, so it can't fix them.
   */
  async function sessionBlocks({ artifacts, loadData }: { artifacts: SessionArtifact[]; loadData: (ids: string[]) => Promise<Map<string, unknown>> }, connections: RunConnection[] | null, room: number) {
    const kept: (SessionBlock & { index: number })[] = [];
    const left: { index: number; warning: string }[] = [];
    const check = async (block: Block, index: number) => (await checkBlocks([block], 'direct', undefined, () => `from_session[${index}]`, connections)).errors[0];
    const data = new Map<string, unknown>();
    let j = artifacts.length - 1;
    for (; j >= 0 && kept.length < room; j--) {
      if (!data.has(artifacts[j].id)) {
        const batch = artifacts.slice(Math.max(0, j + 1 - (room - kept.length)), j + 1).map((a) => a.id);
        const loaded = await loadData(batch);
        // A row gone since (deleted meanwhile) reads as null, which the checks refuse.
        for (const id of batch) data.set(id, loaded.get(id) ?? null);
      }
      const c = sessionBlock({ ...artifacts[j], data: data.get(artifacts[j].id) }, connections);
      let errors = await check(c.block, j);
      if (errors.length && c.block.sql) {
        const snapshot: Block = { ...c.block, sql: undefined, connection: undefined };
        const again = await check(snapshot, j);
        if (!again.length) {
          kept.push({ ...c, block: snapshot, warning: `"${c.title}" is a snapshot: its SQL can't back a block (${errors.join('; ')}).`, index: j });
          continue;
        }
        errors = again;
      }
      if (errors.length) left.push({ index: j, warning: `"${c.title}" was left out: ${errors.join('; ')}` });
      else kept.push({ ...c, index: j });
    }
    kept.reverse();
    const warnings = [...kept.flatMap((k) => (k.warning ? [{ index: k.index, warning: k.warning }] : [])), ...left].sort((x, y) => x.index - y.index).map((w) => w.warning);
    return { kept, dropped: j + 1, warnings };
  }

  async function insertBlock(paperId: string, block: Block, blockCtx: PaperToolCtx, after: string | undefined, position?: 'start' | 'end'): Promise<InsertResult> {
    const r = (await executeInsertPaperBlock({ paper_id: paperId, kind: block.kind, chart: block.kind === 'chart' ? block.chart : undefined, story: block.kind === 'story' ? block.story : undefined, sql: block.sql, connection: block.connection, after_block_id: after, position }, blockCtx)) as { result?: { blockIds?: string[]; ok?: boolean; error?: string }; error?: string };
    return r.error ? { ok: false, error: r.error } : r.result;
  }

  async function insertBlocks(paperId: string, { blocks, blockCtx }: { blocks: Block[]; blockCtx: PaperToolCtx }, at = (i: number) => `blocks[${i}]`) {
    const results = [];
    // In order, each after the previous one when no anchor is given (after_block_id, or position).
    let after: string | undefined;
    for (const [i, block] of blocks.entries()) {
      const anchored = !!(block.after_block_id || block.position);
      let r: InsertResult;
      try {
        r = await insertBlock(paperId, block, blockCtx, anchored ? block.after_block_id : after, block.position);
      } catch (err) {
        r = { ok: false, error: thrownInsert(err, `${at(i)} into paper ${paperId}`) };
      }
      results.push(r);
      if (!anchored) after = r?.blockIds?.[0] ?? after;
    }
    return results;
  }

  /**
   * The id of the paper's last top-level block, not the empty paragraph
   * createPaper ends on after a heading, list or table (blocks go before it);
   * null when its state can't be read.
   */
  async function lastBlockId(paperId: string): Promise<{ id: string | undefined } | null> {
    try {
      const state = await readPaperState(paperId, scope.orgId);
      if (!state) return null;
      const blocks = topLevelBlocks(docFromUpdate(state.update));
      const last = blocks.at(-1);
      return { id: (isTrailingParagraph(last) ? blocks.at(-2) : last)?.getAttribute('id') as string | undefined };
    } catch (err) {
      // The paper exists by now: answer with its id, the items going in at the end.
      console.error(`[paper] Could not read paper ${paperId}'s last block:`, err);
      return null;
    }
  }

  /**
   * content's items from `start` on, each after the last one inserted (the
   * first after the text the paper was created with, or at the start of an
   * empty one): text by an insert op, blocks as edit_paper adds them. Both
   * report the ids they made. A failed item is skipped, with the id it was to
   * go after (null: the start), so a retry lands exactly in its place; with
   * none while the opening text's last block is unknown, as null would send
   * the retry above that text.
   */
  async function insertContent(paperId: string, items: (TextItem | Block)[], start: number, blockCtx: PaperToolCtx | undefined, at = (i: number) => `content[${i}]`) {
    // Nothing after the opening text: no anchor to read.
    const opening = start && start < items.length ? await lastBlockId(paperId) : { id: undefined };
    let after = opening?.id;
    // Until an insert reports its ids: items still go in at the end, but a failed one has no anchor to name.
    let unknown = opening === null;
    let blocksAdded = 0;
    const errors: { at: string; error: string; after_block_id?: string | null }[] = [];
    for (let i = start; i < items.length; i++) {
      const item = items[i];
      let r: InsertResult;
      try {
        if ('markdown' in item) {
          const edited = (await executeEditPaper({ paper_id: paperId, edits: [{ op: 'insert', markdown: item.markdown, after_block_id: after }] }, ctx())) as { results?: { blockIds?: string[]; ok?: boolean; error?: string }[]; error?: string };
          r = edited.error ? { ok: false, error: edited.error } : edited.results?.[0];
        } else {
          r = await insertBlock(paperId, item, blockCtx!, after);
          if (r?.ok) blocksAdded++;
        }
      } catch (err) {
        r = { ok: false, error: thrownInsert(err, `${at(i)} into paper ${paperId}`) };
      }
      const error = r?.error ?? 'Not inserted.';
      if (!r?.ok) errors.push(unknown ? { at: at(i), error: `${error.replace(/\.$/, '')}${scope.lostAnchorHint ?? '; read_paper to find where it goes.'}` } : { at: at(i), error, after_block_id: after ?? null });
      else if (r.blockIds?.length) {
        after = r.blockIds.at(-1);
        unknown = false;
      }
    }
    return { blocksAdded, errors };
  }

  return { ctx, checkBlocks, sessionBlocks, insertBlock, insertBlocks, insertContent };
}
