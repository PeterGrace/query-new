import * as Y from 'yjs';
import { getSchema } from '@tiptap/core';
import type { Schema } from '@tiptap/pm/model';
import { prosemirrorToYXmlFragment, yXmlFragmentToProseMirrorRootNode } from '@tiptap/y-tiptap';
import { PAPER_BLOCK_TYPES, PAPER_FRAGMENT, paperExtensions } from './extensions';
import { isReadablePayload } from './payload';
import { redactForPublic } from './public-view';
import type { PMMark, PMNode, SuggestionAttr } from './types';

// Server-side work on a paper's Yjs document: reading it as ProseMirror JSON,
// and editing it the way a collaborator would, so edits merge with whatever
// people type meanwhile. Edits go straight at the Y.XmlFragment (never "set
// the whole document"), so a concurrent keystroke is never lost.

let schema: Schema | null = null;

export function paperSchema(): Schema {
  schema ??= getSchema(paperExtensions());
  return schema;
}

export const EMPTY_DOC: PMNode = { type: 'doc', content: [{ type: 'paragraph' }] };

export function docFromUpdate(update: Uint8Array | null | undefined): Y.Doc {
  const doc = new Y.Doc();
  if (update && update.length > 0) Y.applyUpdate(doc, update);
  return doc;
}

export interface UpdateSanitizer {
  /** The part of `update` this document didn't have, with deleted content dropped; null when there is none yet. */
  sanitize(update: Uint8Array): Uint8Array | null;
  /** The whole document, without structs still waiting on a missing dependency: sanitize emits those once they apply. */
  state(): Uint8Array;
  destroy(): void;
}

/**
 * Re-encodes stored updates for a reader who must not receive deleted text.
 * A client's batch (Y.mergeUpdates) keeps the content of text it inserted and
 * deleted; applied to a copy of the reader's document, that content is
 * garbage-collected before Yjs emits the transaction's update. Holds one
 * document the size of the paper per reader: start it from the state sent.
 * `publicView`: for a signed-out or other-org reader, also without what
 * public-view.ts keeps from them, in the state and in every update.
 */
export function updateSanitizer(state: Uint8Array, opts: { publicView?: boolean } = {}): UpdateSanitizer {
  const doc = docFromUpdate(state);
  if (opts.publicView) redactForPublic(doc, new Map(), markKey);
  let out: Uint8Array[] = [];
  const onUpdate = (update: Uint8Array) => out.push(update);
  doc.on('update', onUpdate);
  return {
    sanitize(update) {
      out = [];
      // Structs held back for a missing dependency are emitted with the update that supplies it.
      // One remote transaction, as applyUpdate's own: its update is encoded after the redaction.
      Y.transact(
        doc,
        (tr) => {
          Y.applyUpdate(doc, update);
          if (opts.publicView) redactForPublic(doc, tr.beforeState, markKey);
        },
        null,
        false,
      );
      return out.length === 0 ? null : out.length === 1 ? out[0] : Y.mergeUpdates(out);
    },
    state() {
      // encodeStateAsUpdate appends pending structs as they arrived, deleted text included.
      const { pendingStructs, pendingDs } = doc.store;
      doc.store.pendingStructs = null;
      doc.store.pendingDs = null;
      try {
        return Y.encodeStateAsUpdate(doc);
      } finally {
        doc.store.pendingStructs = pendingStructs;
        doc.store.pendingDs = pendingDs;
      }
    },
    destroy() {
      doc.off('update', onUpdate);
      doc.destroy();
    },
  };
}

export function fragmentOf(doc: Y.Doc): Y.XmlFragment {
  return doc.getXmlFragment(PAPER_FRAGMENT);
}

/**
 * Flags a data block whose payload doesn't fit its kind `unreadable`: an
 * editor's update can hold any JSON. The payload is kept, so a version or a
 * copy made from this JSON loses nothing if the check is ever too strict.
 */
function flagUnreadablePayloads(nodes: PMNode[] | undefined): void {
  for (const node of nodes ?? []) {
    if (node.type === 'dataBlock' && node.attrs && !isReadablePayload(node.attrs.kind, node.attrs.payload)) {
      node.attrs.unreadable = true;
    } else {
      flagUnreadablePayloads(node.content);
    }
  }
}

/** extensions.ts's heading levels. */
const HEADING_LEVELS: unknown[] = [1, 2, 3];

/**
 * Heading levels and list starts as the editor draws them (an unknown level
 * as level 1): raw, a -1 or 1e9 level would throw or blow up as '#'.repeat.
 */
function normalizeCounts(nodes: PMNode[] | undefined): void {
  for (const node of nodes ?? []) {
    if (node.type === 'heading' && node.attrs && !HEADING_LEVELS.includes(node.attrs.level)) node.attrs.level = 1;
    if (node.type === 'orderedList' && node.attrs && !(Number.isSafeInteger(node.attrs.start) && (node.attrs.start as number) >= 0)) node.attrs.start = 1;
    normalizeCounts(node.content);
  }
}

/**
 * y-tiptap's reading of the fragment. An editor's update can put there what it
 * can't read (a Y.XmlText right in the fragment throws): then each top-level
 * block is read alone, and those that still throw are left out.
 */
function readFragment(fragment: Y.XmlFragment): PMNode {
  try {
    return yXmlFragmentToProseMirrorRootNode(fragment, paperSchema()).toJSON() as PMNode;
  } catch {
    const content: PMNode[] = [];
    for (const item of fragment.toArray()) {
      if (!(item instanceof Y.XmlElement)) continue;
      try {
        const scratch = new Y.Doc().getXmlFragment('scratch');
        scratch.insert(0, [item.clone()]);
        content.push(...((yXmlFragmentToProseMirrorRootNode(scratch, paperSchema()).toJSON() as PMNode).content ?? []));
      } catch {
        // Unreadable alone too.
      }
    }
    return { type: 'doc', content: content.length > 0 ? content : [{ type: 'paragraph' }] };
  }
}

/**
 * Yjs keeps a BigInt attribute as given, which JSON (versions, jsonb,
 * canonicalJSON) can't hold: as a string. Copies only what holds one: the
 * rest is the document's own values.
 */
function jsonSafe(value: unknown): unknown {
  if (typeof value === 'bigint') return value.toString();
  if (Array.isArray(value)) {
    let out: unknown[] | null = null;
    value.forEach((v, i) => {
      const safe = jsonSafe(v);
      if (safe !== v) (out ??= value.slice())[i] = safe;
    });
    return out ?? value;
  }
  if (value && typeof value === 'object' && !ArrayBuffer.isView(value)) {
    let out: Record<string, unknown> | null = null;
    for (const [k, v] of Object.entries(value)) {
      const safe = jsonSafe(v);
      if (safe !== v) (out ??= { ...value })[k] = safe;
    }
    return out ?? value;
  }
  return value;
}

/** The document as ProseMirror JSON. Content that no longer fits the schema is dropped, as the editor would. */
export function docToJSON(doc: Y.Doc): PMNode {
  const fragment = fragmentOf(doc);
  if (fragment.length === 0) return EMPTY_DOC;
  const json = jsonSafe(readFragment(fragment)) as PMNode;
  flagUnreadablePayloads(json.content);
  normalizeCounts(json.content);
  return json;
}

/** A fresh document holding `json` (a new paper's first content, a restored version). */
export function jsonToUpdate(json: PMNode): Uint8Array {
  const doc = new Y.Doc();
  appendBlocks(doc, json.content ?? []);
  return Y.encodeStateAsUpdate(doc);
}

/** Plain text of a document or node, blocks separated by newlines: search and excerpts. */
export function plainText(node: PMNode): string {
  if (node.type === 'text') return node.text ?? '';
  if (node.type === 'hardBreak') return '\n';
  if (node.type === 'dataBlock') {
    // Raw attributes: an editor's update can make a title any JSON, `{ "toString": 1 }` included, which interpolating throws on.
    const title = titleText(node.attrs?.title) || titleText((node.attrs?.payload as { title?: unknown } | null)?.title);
    return title ? `[${title}]` : '';
  }
  const inner = (node.content ?? []).map(plainText);
  const isBlockContainer = node.type === 'doc' || node.type.endsWith('List') || node.type === 'table' || node.type === 'tableRow' || node.type === 'blockquote' || node.type === 'callout' || node.type === 'listItem' || node.type === 'taskItem';
  return inner.join(isBlockContainer ? '\n' : node.type === 'tableCell' || node.type === 'tableHeader' ? ' ' : '');
}

function titleText(value: unknown): string {
  return typeof value === 'string' ? value : typeof value === 'number' ? String(value) : '';
}

export function excerptOf(text: string, max = 180): string {
  const flat = text.replace(/\s+/g, ' ').trim();
  return flat.length > max ? `${flat.slice(0, max - 1)}…` : flat;
}

/** Builds Y elements for `nodes` in a scratch document, with the editor's own encoding. */
function yNodesFor(nodes: PMNode[]): Array<Y.XmlElement | Y.XmlText> {
  if (nodes.length === 0) return [];
  const scratch = new Y.Doc();
  const pmDoc = paperSchema().nodeFromJSON({ type: 'doc', content: nodes });
  const fragment = scratch.getXmlFragment('scratch');
  prosemirrorToYXmlFragment(pmDoc, fragment);
  // An un-integrated copy can go into another document.
  return fragment.toArray().map((item) => (item as Y.XmlElement | Y.XmlText).clone());
}

/** The Y.XmlText attribute key and value a mark is stored under (overlapping marks are keyed by a hash). */
export function markAttributes(mark: PMMark): Record<string, unknown> {
  const scratch = new Y.Doc();
  const fragment = scratch.getXmlFragment('scratch');
  prosemirrorToYXmlFragment(paperSchema().nodeFromJSON({ type: 'doc', content: [{ type: 'paragraph', content: [{ type: 'text', text: 'x', marks: [mark] }] }] }), fragment);
  const text = (fragment.get(0) as Y.XmlElement).get(0) as Y.XmlText;
  const delta = text.toDelta() as Array<{ attributes?: Record<string, unknown> }>;
  return delta[0]?.attributes ?? {};
}

function markKey(mark: PMMark): string {
  const key = Object.keys(markAttributes(mark))[0];
  if (!key) throw new Error(`No key for a ${mark.type} mark`);
  return key;
}

export function topLevelBlocks(doc: Y.Doc): Y.XmlElement[] {
  return fragmentOf(doc).toArray().filter((item): item is Y.XmlElement => item instanceof Y.XmlElement);
}

export function blockIndexById(doc: Y.Doc, blockId: string): number {
  return fragmentOf(doc).toArray().findIndex((item) => item instanceof Y.XmlElement && item.getAttribute('id') === blockId);
}

const BLOCK_TYPES = new Set<string>(PAPER_BLOCK_TYPES);

/**
 * Gives blocks without an id one, nested ones too (in a list, a quote, a
 * table): the editor's UniqueID would, and the first editor to open the paper
 * would store them as its own edit.
 */
function ensureIds(elements: Array<Y.XmlElement | Y.XmlText>): void {
  for (const el of elements) {
    if (!(el instanceof Y.XmlElement)) continue;
    if (BLOCK_TYPES.has(el.nodeName) && !el.getAttribute('id')) el.setAttribute('id', crypto.randomUUID());
    ensureIds(el.toArray().filter((child): child is Y.XmlElement | Y.XmlText => child instanceof Y.XmlElement || child instanceof Y.XmlText));
  }
}

/**
 * Ends the document on an empty paragraph, as the editor's TrailingNode would:
 * otherwise every editor that opens it adds one, each its own.
 */
export function endOnParagraph(fragment: Y.XmlFragment): void {
  const last = fragment.length > 0 ? fragment.get(fragment.length - 1) : null;
  if (last instanceof Y.XmlElement && last.nodeName === 'paragraph') return;
  const trailing = new Y.XmlElement('paragraph');
  fragment.insert(fragment.length, [trailing]);
  trailing.setAttribute('id', crypto.randomUUID());
}

/** Inserts blocks at `index` (default: the end) and returns their ids. */
export function insertBlocks(doc: Y.Doc, nodes: PMNode[], index?: number, origin?: unknown): string[] {
  const elements = yNodesFor(nodes);
  const fragment = fragmentOf(doc);
  doc.transact(() => {
    fragment.insert(Math.min(index ?? fragment.length, fragment.length), elements);
    // After the insert: an un-integrated type can't be read.
    ensureIds(elements);
    endOnParagraph(fragment);
  }, origin);
  return elements.map((el) => (el instanceof Y.XmlElement ? String(el.getAttribute('id') ?? '') : ''));
}

export function appendBlocks(doc: Y.Doc, nodes: PMNode[], origin?: unknown): string[] {
  return insertBlocks(doc, nodes, undefined, origin);
}

export function setBlockSuggestion(block: Y.XmlElement, suggestion: SuggestionAttr | null): void {
  // y-prosemirror stores attributes as they are; a null attribute is the default.
  if (suggestion) block.setAttribute('suggestion', suggestion as unknown as string);
  else block.removeAttribute('suggestion');
}

/** Every text run inside an element, in document order. */
function textRuns(el: Y.XmlElement): Y.XmlText[] {
  const runs: Y.XmlText[] = [];
  for (const child of el.toArray()) {
    if (child instanceof Y.XmlText) runs.push(child);
    else if (child instanceof Y.XmlElement) runs.push(...textRuns(child));
  }
  return runs;
}

const SUGGESTION_KEY = /^suggestion(Insert|Delete)(--|$)/;
const SUGGESTED_DELETE_KEY = /^suggestionDelete(--|$)/;

/**
 * Text a search passes over, by its attributes: `suggestions`, text a pending
 * suggestion marks (inserted or deleted); `allButSuggestedDeletes`, all but
 * text suggested for deletion.
 */
export type TextSkip = 'suggestions' | 'allButSuggestedDeletes';

const SKIPPED: Record<TextSkip, (keys: string[]) => boolean> = {
  suggestions: (keys) => keys.some((k) => SUGGESTION_KEY.test(k)),
  allButSuggestedDeletes: (keys) => !keys.some((k) => SUGGESTED_DELETE_KEY.test(k)),
};

/** A run's text, embeds as U+FFFC; with `masked`, so is text whose attribute keys it holds for, so no match falls in it. */
function runString(run: Y.XmlText, masked?: (keys: string[]) => boolean): string {
  return (run.toDelta() as Array<{ insert: unknown; attributes?: Record<string, unknown> }>)
    .map((d) => {
      if (typeof d.insert !== 'string') return '\uFFFC';
      if (masked?.(Object.keys(d.attributes ?? {}))) return '\uFFFC'.repeat(d.insert.length);
      return d.insert;
    })
    .join('');
}

export interface TextMatch {
  run: Y.XmlText;
  index: number;
  length: number;
}

/**
 * Whether the schema lets `run`'s node carry `markName`. A code block takes
 * none: y-tiptap can't build a node holding one, and deletes it from the
 * document, so every open editor stores the deletion.
 */
export function runAllowsMark(run: Y.XmlText, markName: string): boolean {
  const parent = run.parent;
  if (!(parent instanceof Y.XmlElement)) return false;
  const nodeType = paperSchema().nodes[parent.nodeName];
  const markType = paperSchema().marks[markName];
  return !!nodeType && !!markType && nodeType.allowsMarkType(markType);
}

/**
 * The first place `find` occurs in a block's text (or anywhere, without a
 * block), within one run of text: a match can't span a line break or an image.
 * With `markName`, only in text that may carry that mark (see runAllowsMark).
 * With `skip`, not in the text it names (TextSkip): a second suggested replace
 * of the same words moves on to their next occurrence. With
 * `skipSuggestedInsertBlocks`, not in a block suggested as an insert either.
 */
export function findText(
  doc: Y.Doc,
  find: string,
  blockId?: string | null,
  markName?: string,
  opts?: { skip?: TextSkip; skipSuggestedInsertBlocks?: boolean },
): TextMatch | null {
  if (!find) return null;
  const blocks = blockId ? topLevelBlocks(doc).filter((b) => b.getAttribute('id') === blockId) : topLevelBlocks(doc);
  for (const block of blocks) {
    for (const run of textRuns(block)) {
      if (markName && !runAllowsMark(run, markName)) continue;
      if (opts?.skipSuggestedInsertBlocks && inSuggestedInsertBlock(run)) continue;
      const index = runString(run, opts?.skip && SKIPPED[opts.skip]).indexOf(find);
      if (index !== -1) return { run, index, length: find.length };
    }
  }
  return null;
}

/** Whether a run is in a block suggested as an insert. A block suggested for deletion keeps or drops an edit in it whole. */
function inSuggestedInsertBlock(run: Y.XmlText): boolean {
  for (let el: Y.AbstractType<unknown> | null = run.parent; el instanceof Y.XmlElement; el = el.parent) {
    if ((el.getAttribute('suggestion') as unknown as SuggestionAttr | undefined)?.kind === 'insert') return true;
  }
  return false;
}

/** Marks a match with `mark` (a suggested deletion, a comment anchor). */
export function formatMatch(match: TextMatch, mark: PMMark): void {
  match.run.format(match.index, match.length, markAttributes(mark));
}

/** The formatting (bold, links…) of the text a match starts in, without any suggestion or comment marks. */
export function formattingAt(match: TextMatch): Record<string, unknown> {
  let offset = 0;
  for (const d of match.run.toDelta() as Array<{ insert: unknown; attributes?: Record<string, unknown> }>) {
    const len = typeof d.insert === 'string' ? d.insert.length : 1;
    if (match.index < offset + len) {
      return Object.fromEntries(Object.entries(d.attributes ?? {}).filter(([k]) => !/^(suggestionInsert|suggestionDelete|comment)(--|$)/.test(k)));
    }
    offset += len;
  }
  return {};
}

/** Inserts `text` right after a match, formatted like it, carrying `mark`. */
export function insertAfterMatch(match: TextMatch, text: string, mark: PMMark): void {
  match.run.insert(match.index + match.length, text, { ...formattingAt(match), ...markAttributes(mark) });
}

export function blockText(block: Y.XmlElement): string {
  return textRuns(block).map((run) => runString(run)).join(' ');
}

/** JSON with sorted keys: jsonb reorders keys, so a stored version and a fresh read compare by value. */
export function canonicalJSON(value: unknown): string {
  if (typeof value === 'bigint') return JSON.stringify(value.toString());
  if (Array.isArray(value)) return `[${value.map(canonicalJSON).join(',')}]`;
  if (value && typeof value === 'object') {
    const entries = Object.entries(value as Record<string, unknown>).filter(([, v]) => v !== undefined).sort(([a], [b]) => (a < b ? -1 : a > b ? 1 : 0));
    return `{${entries.map(([k, v]) => `${JSON.stringify(k)}:${canonicalJSON(v)}`).join(',')}}`;
  }
  return JSON.stringify(value) ?? 'null';
}
