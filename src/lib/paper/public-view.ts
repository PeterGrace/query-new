import * as Y from 'yjs';
import type { ChartConfig } from '@/types';
import { configWithoutSql } from '@/lib/dashboards/public-dto';
import { isAssistantAuthor } from './assistant';
import type { PMMark, PMNode } from './types';

// What a signed-out or other-org reader of a public paper gets, as a public
// dashboard's viewer does (src/lib/dashboards/public-dto.ts): the document as
// drawn, without what each data block runs (its SQL, also inside a chart's
// config, and its connection, artifact and session ids) and without who
// suggested an edit (an MCP caller's suggestions carry their email). Editors
// and the paper's org keep everything.

/** Data block attributes a public reader doesn't get. */
export const PUBLIC_HIDDEN_BLOCK_ATTRS: ReadonlySet<string> = new Set(['sql', 'connectionId', 'artifactId', 'sessionId']);

/** Stands in for a person's name on a suggestion; query's own suggestions keep its name. */
export const PUBLIC_SUGGESTION_AUTHOR = 'Someone';

const SUGGESTION_MARK = /^suggestion(Insert|Delete)(--|$)/;

/** Also without the run id: it names the run, as the clientId stream-projection.ts drops does. */
function publicAuthor<T>(value: T): T {
  if (!value || typeof value !== 'object' || Array.isArray(value)) return value;
  const { author, runId } = value as { author?: unknown; runId?: unknown };
  const keepAuthor = author == null || (typeof author === 'string' && (isAssistantAuthor(author) || author === PUBLIC_SUGGESTION_AUTHOR));
  if (keepAuthor && runId == null) return value;
  return { ...value, ...(!keepAuthor && { author: PUBLIC_SUGGESTION_AUTHOR }), ...(runId != null && { runId: null }) };
}

/**
 * Total: an editor's /sync update can hold any JSON, and a throw mid-redaction
 * would leave the items after it as stored. A config it can't read becomes null.
 * Whatever the block's kind: a chart's config stays a chart's under another
 * kind, and a slide holds one at `visual.chart`.
 */
function publicPayload(payload: unknown): unknown {
  if (!payload || typeof payload !== 'object' || Array.isArray(payload)) return payload;
  try {
    let out: object = chartWithoutSql(payload as ChartConfig);
    const visual = (out as { visual?: { chart?: unknown } }).visual;
    if (visual && typeof visual === 'object' && visual.chart && typeof visual.chart === 'object' && !Array.isArray(visual.chart)) {
      const chart = chartWithoutSql(visual.chart as ChartConfig);
      if (chart !== visual.chart) out = { ...out, visual: { ...visual, chart } };
    }
    return out;
  } catch {
    return null;
  }
}

/** The config itself when it holds no SQL: once stripped, left as is, since stripping again would lose has_query. */
function chartWithoutSql(chart: ChartConfig): ChartConfig {
  const hasSql = chart.aggregate?.query !== undefined || (chart.granularity?.options ?? []).some((o) => o.query !== undefined);
  return hasSql ? (configWithoutSql('chart', chart) as ChartConfig) : chart;
}

/** A data block's attributes as a public reader gets them. */
function publicBlockAttrs(attrs: Record<string, unknown>): Record<string, unknown> {
  const out: Record<string, unknown> = {};
  for (const [key, value] of Object.entries(attrs)) {
    if (PUBLIC_HIDDEN_BLOCK_ATTRS.has(key)) out[key] = null;
    else if (key === 'payload') out[key] = publicPayload(value);
    else out[key] = value;
  }
  return out;
}

/** The ProseMirror JSON a public reader gets (the Markdown export). */
export function toPublicPaperJSON(node: PMNode): PMNode {
  let attrs = node.attrs;
  if (attrs && node.type === 'dataBlock') attrs = publicBlockAttrs(attrs);
  if (attrs && 'suggestion' in attrs) attrs = { ...attrs, suggestion: publicAuthor(attrs.suggestion) };
  const marks = node.marks?.map((m): PMMark => (SUGGESTION_MARK.test(m.type) && m.attrs ? { ...m, attrs: publicAuthor(m.attrs) } : m));
  return {
    ...node,
    ...(attrs && { attrs }),
    ...(marks && { marks }),
    ...(node.content && { content: node.content.map(toPublicPaperJSON) }),
  };
}

/**
 * Per document: a suggestion mark's stored key to its public one. The stored
 * key ends in a hash of the mark's attributes, the author's email included, so
 * a reader could test a guessed email against it; the public key hashes the
 * public attributes. Kept for the document's life: a mark's end (null under
 * the same key) can come in a later update than its start.
 */
const publicKeys = new WeakMap<Y.Doc, Map<string, string>>();

/** The key y-prosemirror stores a mark under (ydoc.ts's markAttributes). */
export type MarkKeyOf = (mark: PMMark) => string;

/**
 * Replaces, in place, the values a public reader doesn't get in every item
 * added to `doc` since `before` (an empty map: the whole document). Only the
 * values change (and suggestion marks' keys), never an item's id or length, so
 * later updates from the paper still apply on top, and an update or state
 * encoded afterwards carries the replacements only. Call it inside the
 * transaction that added the items: the update Yjs emits for it is encoded after this.
 */
export function redactForPublic(doc: Y.Doc, before: Map<number, number>, keyOf: MarkKeyOf): void {
  let keys = publicKeys.get(doc);
  if (!keys) publicKeys.set(doc, (keys = new Map()));
  const items: Y.Item[] = [];
  for (const [client, structs] of doc.store.clients) {
    const from = before.get(client) ?? 0;
    const last = structs[structs.length - 1];
    if (!last || last.id.clock + last.length <= from) continue;
    for (let i = from === 0 ? 0 : Y.findIndexSS(structs, from); i < structs.length; i++) {
      const item = structs[i];
      if (item instanceof Y.Item) items.push(item);
    }
  }
  // Every start first: an end takes its start's key, wherever the two are.
  for (const item of items) {
    const content = item.content;
    if (content instanceof Y.ContentFormat && SUGGESTION_MARK.test(content.key) && content.value && !keys.has(content.key)) {
      keys.set(content.key, publicKey(content.key, content.value, keyOf));
    }
  }
  for (const item of items) redactItem(item, keys);
}

function publicKey(key: string, value: unknown, keyOf: MarkKeyOf): string {
  const name = key.replace(/--.*$/, '');
  try {
    return keyOf({ type: name, attrs: publicAuthor(value) as Record<string, unknown> });
  } catch {
    // Attributes the schema can't take: a fixed key, which says nothing.
    return `${name}--AAAAAAAA`;
  }
}

function redactItem(item: Y.Item, keys: Map<string, string>): void {
  const content = item.content;
  if (content instanceof Y.ContentFormat) {
    if (SUGGESTION_MARK.test(content.key)) {
      const value = publicAuthor(content.value);
      const key = keys.get(content.key) ?? content.key;
      if (value !== content.value || key !== content.key) item.content = new Y.ContentFormat(key, value);
    }
    return;
  }
  if (!(content instanceof Y.ContentAny) || item.parentSub === null || !(item.parent instanceof Y.XmlElement)) return;
  const key = item.parentSub;
  const el = item.parent;
  if (key === 'suggestion') replaceValues(item, content, publicAuthor);
  else if (el.nodeName !== 'dataBlock') return;
  else if (PUBLIC_HIDDEN_BLOCK_ATTRS.has(key)) replaceValues(item, content, () => null);
  else if (key === 'payload') replaceValues(item, content, publicPayload);
}

function replaceValues(item: Y.Item, content: Y.ContentAny, map: (value: unknown) => unknown): void {
  const next = content.arr.map(map);
  if (next.some((v, i) => v !== content.arr[i])) item.content = new Y.ContentAny(next);
}
