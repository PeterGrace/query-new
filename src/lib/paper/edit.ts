import * as Y from 'yjs';
import { z } from 'zod';
import { appendUpdate, readPaperState } from './sync';
import { announceAgent } from './agent-presence';
import { isUuid } from './ids';
import { markdownToBlocks } from './markdown';
import { blockIndexById, blockText, docFromUpdate, endOnParagraph, findText, formatMatch, formattingAt, fragmentOf, insertAfterMatch, insertBlocks, setBlockSuggestion, topLevelBlocks, type TextMatch } from './ydoc';
import type { DataBlockAttrs, PMNode, SuggestionAttr } from './types';

// Edits to a paper made on the server: the agent's (always suggestions) and
// MCP's (direct by default, the token's owner being the author). Each batch
// is one Yjs update, so it lands for every open editor at once and merges with
// what they type meanwhile.

const anchor = {
  after_block_id: z.string().optional().describe('Insert after this block ([#id] in read_paper). Omit to use `position`.'),
  position: z.enum(['start', 'end']).optional().describe("Where to insert when no after_block_id is given. Default 'end'."),
};

export const paperEditOpSchema = z.discriminatedUnion('op', [
  z.object({
    op: z.literal('insert'),
    markdown: z.string().min(1).describe('GitHub-flavoured Markdown: headings, lists, task lists, tables, quotes, code. ![alt](asset:<id>) places an uploaded image.'),
    ...anchor,
  }),
  z.object({
    op: z.literal('replace'),
    block_id: z.string().optional().describe('The block the text is in; omit to search the whole paper.'),
    find: z.string().min(1).describe('Exact text to replace, within one paragraph or heading.'),
    replace: z.string().describe('The new text (plain).'),
  }),
  z.object({
    op: z.literal('delete'),
    block_id: z.string().describe('The block to delete, or the block holding `find`.'),
    find: z.string().optional().describe('Delete only this exact text in the block.'),
  }),
]);

export type PaperEditOp = z.infer<typeof paperEditOpSchema>;

export type PaperEditMode = 'suggest' | 'direct';

export interface ApplyEditsInput {
  paperId: string;
  orgId: string;
  mode: PaperEditMode;
  /** Shown on suggestions: the assistant ('query'), or the MCP caller's email. */
  author: string;
  userId?: string | null;
  runId?: string | null;
  clientId: string;
}

export interface EditResult {
  op: string;
  ok: boolean;
  blockIds?: string[];
  suggestionId?: string;
  error?: string;
}

/**
 * An empty, unsuggested paragraph, as the editors' TrailingNode keeps last:
 * placement goes before it, and a walk anchoring on the last block skips it.
 */
export function isTrailingParagraph(item: unknown): boolean {
  return (
    item instanceof Y.XmlElement &&
    item.nodeName === 'paragraph' &&
    !item.getAttribute('suggestion') &&
    blockText(item) === '' &&
    !item.toArray().some((child) => child instanceof Y.XmlElement)
  );
}

function insertIndex(doc: Y.Doc, op: { after_block_id?: string; position?: 'start' | 'end' }): number | string {
  if (op.after_block_id) {
    const index = blockIndexById(doc, op.after_block_id);
    if (index === -1) return `No block ${op.after_block_id}; read_paper lists the ids.`;
    return index + 1;
  }
  if (op.position === 'start') return 0;
  // Before the trailing empty paragraph (the editors' TrailingNode's): after
  // it, insertBlocks ends on a new one, and neither is in the suggestion, so
  // inserts in reading order would leave a blank paragraph between blocks.
  const items = fragmentOf(doc).toArray();
  return isTrailingParagraph(items.at(-1)) ? items.length - 1 : items.length;
}

function removeBlock(block: Y.XmlElement): void {
  const fragment = block.parent as Y.XmlFragment;
  fragment.delete(fragment.toArray().indexOf(block), 1);
  // The last block deleted: the editors' TrailingNode would each add a paragraph of its own.
  endOnParagraph(fragment);
}

/** Inserts blocks (suggested, in suggest mode) and returns their ids or an error. */
function insertNodes(doc: Y.Doc, nodes: PMNode[], at: { after_block_id?: string; position?: 'start' | 'end' }, input: ApplyEditsInput, suggestionId: string): EditResult {
  const index = insertIndex(doc, at);
  if (typeof index === 'string') return { op: 'insert', ok: false, error: index };
  if (nodes.length === 0) return { op: 'insert', ok: false, error: 'Nothing to insert' };
  const ids = insertBlocks(doc, nodes, index);
  if (input.mode === 'suggest') {
    const blocks = topLevelBlocks(doc);
    for (const id of ids) {
      const block = blocks.find((b) => b.getAttribute('id') === id);
      if (block) setBlockSuggestion(block, { id: suggestionId, kind: 'insert', author: input.author, runId: input.runId ?? null });
    }
  }
  return { op: 'insert', ok: true, blockIds: ids, ...(input.mode === 'suggest' && { suggestionId }) };
}

/**
 * In suggest mode, the text a new suggestion may mark: not what a pending one
 * already marks. Inside another's insert, rejecting that one alone would leave
 * this one's text as a loose fragment.
 */
function findToSuggest(doc: Y.Doc, find: string, blockId: string | undefined): TextMatch | null {
  return findText(doc, find, blockId, 'suggestionDelete', { skip: 'suggestions' });
}

/**
 * Directly, the text an edit may change: not in a pending text suggestion or a
 * suggested-insert block, where rejecting it would leave the edit as a
 * fragment, or take it with the block.
 */
function findDirect(doc: Y.Doc, find: string, blockId: string | undefined): TextMatch | null {
  return findText(doc, find, blockId, undefined, { skip: 'suggestions', skipSuggestedInsertBlocks: true });
}

/**
 * Why `find` matched nothing: it isn't there, or (a suggestion) it is only in
 * text already suggested for deletion, or overlaps a pending suggestion, or is
 * in text that takes no marks, a code block's, which a mark would delete.
 */
function notFound(doc: Y.Doc, find: string, blockId: string | undefined, suggest: boolean): string {
  if (suggest && findText(doc, find, blockId, 'suggestionDelete', { skip: 'allButSuggestedDeletes' })) {
    return `"${find.slice(0, 80)}" is already suggested for deletion${blockId ? ` in block ${blockId}` : ''}, and occurs nowhere else there. To change a pending suggestion, leave it to be rejected and suggest again.`;
  }
  if (suggest && findText(doc, find, blockId, 'suggestionDelete')) {
    return `"${find.slice(0, 80)}" overlaps a pending suggestion${blockId ? ` in block ${blockId}` : ''}, and occurs nowhere else there. To change a pending suggestion, leave it to be accepted or rejected, then suggest again.`;
  }
  const unmarkable = suggest ? findText(doc, find, blockId) : null;
  if (unmarkable) {
    const node = (unmarkable.run.parent as Y.XmlElement).nodeName;
    return `Text in a ${node} can't carry a suggestion: "${find.slice(0, 80)}". Suggest the whole block instead: delete it by block_id, then insert its new version.`;
  }
  return `Text not found${blockId ? ` in block ${blockId}` : ''}: "${find.slice(0, 80)}"`;
}

function applyOne(doc: Y.Doc, op: PaperEditOp, input: ApplyEditsInput): EditResult {
  const suggestionId = crypto.randomUUID();
  const markAttrs = { id: suggestionId, author: input.author, runId: input.runId ?? null };
  switch (op.op) {
    case 'insert':
      return insertNodes(doc, withAssetSrc(markdownToBlocks(op.markdown), input.paperId), op, input, suggestionId);
    case 'replace': {
      const suggest = input.mode === 'suggest';
      const match = suggest ? findToSuggest(doc, op.find, op.block_id) : findDirect(doc, op.find, op.block_id);
      if (!match && !suggest && findText(doc, op.find, op.block_id)) {
        return { op: op.op, ok: false, error: `"${op.find.slice(0, 80)}" is in a pending suggestion: accept or reject it first.` };
      }
      if (!match) return { op: op.op, ok: false, error: notFound(doc, op.find, op.block_id, suggest) };
      if (suggest) {
        formatMatch(match, { type: 'suggestionDelete', attrs: markAttrs });
        if (op.replace) insertAfterMatch(match, op.replace, { type: 'suggestionInsert', attrs: markAttrs });
        return { op: op.op, ok: true, suggestionId };
      }
      replaceDirect(match, op.replace);
      return { op: op.op, ok: true };
    }
    case 'delete': {
      const blocks = topLevelBlocks(doc);
      const block = blocks.find((b) => b.getAttribute('id') === op.block_id);
      if (!block) return { op: op.op, ok: false, error: `No block ${op.block_id}` };
      if (op.find) {
        const suggest = input.mode === 'suggest';
        const match = suggest ? findToSuggest(doc, op.find, op.block_id) : findText(doc, op.find, op.block_id);
        if (!match) return { op: op.op, ok: false, error: notFound(doc, op.find, op.block_id, suggest) };
        if (input.mode === 'suggest') formatMatch(match, { type: 'suggestionDelete', attrs: markAttrs });
        else match.run.delete(match.index, match.length);
        return { op: op.op, ok: true, ...(input.mode === 'suggest' && { suggestionId }) };
      }
      if (input.mode === 'suggest') {
        // A delete would replace a pending insert, and rejecting it would then keep a block nobody accepted.
        const pending = block.getAttribute('suggestion') as unknown as SuggestionAttr | undefined;
        if (pending?.kind === 'insert') {
          // Every run writes as 'query': only the run (or the MCP caller, with no run) that suggested it may withdraw it.
          if (pending.author !== input.author || (pending.runId ?? null) !== (input.runId ?? null)) {
            return { op: op.op, ok: false, error: `Block ${op.block_id} is another author's or run's suggested insert, not accepted yet: leave it to be accepted or rejected.` };
          }
          // Its own insert, not accepted yet: withdrawn, as rejecting it would.
          removeBlock(block);
          return { op: op.op, ok: true };
        }
        setBlockSuggestion(block, { id: suggestionId, kind: 'delete', author: input.author, runId: input.runId ?? null } satisfies SuggestionAttr);
        return { op: op.op, ok: true, suggestionId };
      }
      removeBlock(block);
      return { op: op.op, ok: true };
    }
  }
}

/** `asset:<id>` images point at the paper's asset route. */
export function withAssetSrc(nodes: PMNode[], paperId: string): PMNode[] {
  return nodes.map((node) => {
    const content = node.content ? withAssetSrc(node.content, paperId) : undefined;
    const assetId = node.type === 'image' ? node.attrs?.assetId : null;
    return {
      ...node,
      ...(isUuid(assetId) && { attrs: { ...node.attrs, src: `/api/papers/${paperId}/assets/${assetId}` } }),
      ...(content && { content }),
    };
  });
}

function replaceDirect(match: TextMatch, text: string): void {
  // Keep the formatting the replaced text had where it started, not its comment marks.
  const attributes = formattingAt(match);
  match.run.delete(match.index, match.length);
  if (text) match.run.insert(match.index, text, attributes);
}

// The papers each in-flight run changed, for the version saved when it ends
// (the run executes in this process, tools included).
const editedByRun = new Map<string, Set<string>>();

function rememberEdit(runId: string, paperId: string): void {
  const set = editedByRun.get(runId) ?? new Set<string>();
  set.add(paperId);
  // Most recently edited last: past 500 runs (some never read, e.g. a crashed run), the one idle longest goes, not one in flight.
  editedByRun.delete(runId);
  editedByRun.set(runId, set);
  if (editedByRun.size > 500) editedByRun.delete(editedByRun.keys().next().value!);
}

/** The papers `runId` edited, forgotten once read. */
export function takePapersEditedBy(runId: string): string[] {
  const set = editedByRun.get(runId);
  editedByRun.delete(runId);
  return set ? [...set] : [];
}

/** Loads the paper, applies `mutate` as one transaction, and stores the diff. */
export async function mutatePaper<T>(input: ApplyEditsInput, mutate: (doc: Y.Doc) => T): Promise<{ result: T; seq: number | null }> {
  const state = await readPaperState(input.paperId, input.orgId);
  if (!state) throw new Error('Paper not found');
  const doc = docFromUpdate(state.update);
  let result!: T;
  // The transaction's own update, only when it changed something: a diff
  // against the state vector carries the whole delete set, so it is never
  // empty for a paper that ever had a deletion.
  const changes: Uint8Array[] = [];
  const onUpdate = (update: Uint8Array) => changes.push(update);
  doc.on('update', onUpdate);
  try {
    doc.transact(() => {
      result = mutate(doc);
    });
  } finally {
    doc.off('update', onUpdate);
  }
  if (changes.length === 0) return { result, seq: null };
  const diff = changes.length === 1 ? changes[0] : Y.mergeUpdates(changes);
  const seq = await appendUpdate({ paperId: input.paperId, orgId: input.orgId, update: diff, clientId: input.clientId, userId: input.userId, runId: input.runId });
  if (input.runId) {
    rememberEdit(input.runId, input.paperId);
    void announceAgent(input.paperId, input.runId, 'Suggesting edits').catch(() => {});
  }
  return { result, seq };
}

/** Applies ops to a loaded document (one transaction's worth); applyPaperEdits stores the result. */
export function applyEditsToDoc(doc: Y.Doc, ops: PaperEditOp[], input: ApplyEditsInput): EditResult[] {
  return ops.map((op) => applyOne(doc, op, input));
}

export async function applyPaperEdits(input: ApplyEditsInput, ops: PaperEditOp[]): Promise<EditResult[]> {
  const { result } = await mutatePaper(input, (doc) => applyEditsToDoc(doc, ops, input));
  return result;
}

export interface InsertNodeInput {
  node: PMNode;
  after_block_id?: string;
  position?: 'start' | 'end';
}

/** Inserts one data block or image node (suggested in suggest mode). */
export async function insertPaperNode(input: ApplyEditsInput, at: InsertNodeInput): Promise<EditResult> {
  const { result } = await mutatePaper(input, (doc) => insertNodes(doc, [at.node], at, input, crypto.randomUUID()));
  return result;
}

export function dataBlockNode(attrs: Partial<DataBlockAttrs> & Pick<DataBlockAttrs, 'kind' | 'payload'>): PMNode {
  return {
    type: 'dataBlock',
    attrs: {
      kind: attrs.kind,
      payload: attrs.payload,
      sql: attrs.sql ?? null,
      artifactId: attrs.artifactId ?? null,
      sessionId: attrs.sessionId ?? null,
      connectionId: attrs.connectionId ?? null,
      refreshedAt: attrs.refreshedAt ?? new Date().toISOString(),
      title: attrs.title ?? null,
    },
  };
}

export function imageNode(assetId: string, paperId: string, alt?: string | null, caption?: string | null): PMNode {
  return { type: 'image', attrs: { assetId, src: `/api/papers/${paperId}/assets/${assetId}`, alt: alt ?? null, caption: caption ?? null } };
}
