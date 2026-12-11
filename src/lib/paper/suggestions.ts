import type { Editor } from '@tiptap/core';
import type { Node as PMNodeType, Mark } from '@tiptap/pm/model';
import type { SuggestionAttr } from './types';
import { ASSISTANT_AUTHOR, ASSISTANT_NAME, isAssistantAuthor } from './assistant';

// Accepting and rejecting the agent's suggestions in the editor. Each is one
// transaction, so it syncs to everyone and undoes as a unit.

export interface SuggestionSummary {
  id: string;
  author: string;
  runId: string | null;
  /** What it does, for the review bar: "adds 2 blocks", "replaces …". */
  kinds: Set<'insert-text' | 'delete-text' | 'insert-block' | 'delete-block'>;
  /** Where it starts, to scroll to. */
  from: number;
  preview: string;
}

/** Every pending suggestion in the document, in document order. */
export function listSuggestions(doc: PMNodeType): SuggestionSummary[] {
  const byId = new Map<string, SuggestionSummary>();
  const touch = (id: string, author: string, runId: string | null, pos: number) => {
    let s = byId.get(id);
    if (!s) {
      s = { id, author, runId, kinds: new Set(), from: pos, preview: '' };
      byId.set(id, s);
    }
    return s;
  };
  doc.descendants((node, pos) => {
    const block = node.attrs?.suggestion as SuggestionAttr | null | undefined;
    if (block?.id) {
      const s = touch(block.id, block.author, block.runId ?? null, pos);
      s.kinds.add(block.kind === 'insert' ? 'insert-block' : 'delete-block');
      if (!s.preview) s.preview = node.textContent.slice(0, 80) || (node.type.name === 'dataBlock' ? String(node.attrs.title ?? 'a chart') : node.type.name);
    }
    if (node.isText) {
      for (const mark of node.marks) {
        if (mark.type.name !== 'suggestionInsert' && mark.type.name !== 'suggestionDelete') continue;
        const id = mark.attrs.id as string | null;
        if (!id) continue;
        const s = touch(id, String(mark.attrs.author ?? ASSISTANT_AUTHOR), (mark.attrs.runId as string | null) ?? null, pos);
        s.kinds.add(mark.type.name === 'suggestionInsert' ? 'insert-text' : 'delete-text');
        if (s.preview.length < 80) s.preview += node.text ?? '';
      }
    }
    return true;
  });
  return [...byId.values()].sort((a, b) => a.from - b.from);
}

/** Who a suggestion's popover names: query, or the MCP caller (an email; "Someone" in the public view). */
export function suggestedByLabel(author: string | null | undefined): string {
  return `Suggested by ${!author || isAssistantAuthor(author) ? ASSISTANT_NAME : author}`;
}

type Range = { from: number; to: number };

/**
 * Resolves suggestions in one transaction. `ids` null: every suggestion.
 * Accepting keeps inserted content and removes deleted content; rejecting
 * does the reverse.
 */
export function resolveSuggestions(editor: Editor, ids: ReadonlySet<string> | null, accept: boolean): boolean {
  const { state } = editor;
  const matches = (id: unknown) => typeof id === 'string' && (ids === null || ids.has(id));
  const removeRanges: Range[] = [];
  const unmark: Array<Range & { mark: Mark }> = [];
  const clearBlocks: Array<{ pos: number; node: PMNodeType }> = [];

  state.doc.descendants((node, pos) => {
    const block = node.attrs?.suggestion as SuggestionAttr | null | undefined;
    if (block && matches(block.id)) {
      const keep = (block.kind === 'insert') === accept;
      // A kept block's own text suggestions are resolved with it, not left for a second click.
      if (keep) {
        clearBlocks.push({ pos, node });
        return true;
      }
      removeRanges.push({ from: pos, to: pos + node.nodeSize });
      return false;
    }
    if (node.isText) {
      for (const mark of node.marks) {
        const name = mark.type.name;
        if ((name !== 'suggestionInsert' && name !== 'suggestionDelete') || !matches(mark.attrs.id)) continue;
        const keep = (name === 'suggestionInsert') === accept;
        const range = { from: pos, to: pos + node.nodeSize };
        if (keep) unmark.push({ ...range, mark });
        else removeRanges.push(range);
      }
    }
    return true;
  });
  if (removeRanges.length === 0 && unmark.length === 0 && clearBlocks.length === 0) return false;

  const tr = state.tr;
  for (const { pos, node } of clearBlocks) tr.setNodeMarkup(pos, undefined, { ...node.attrs, suggestion: null });
  for (const { from, to, mark } of unmark) tr.removeMark(from, to, mark);
  // Back to front, so earlier positions stay valid.
  for (const { from, to } of removeRanges.sort((a, b) => b.from - a.from)) tr.delete(tr.mapping.map(from), tr.mapping.map(to));
  editor.view.dispatch(tr);
  return true;
}

/** The suggestion id at a DOM element (a suggested text span or block), if any. */
export function suggestionIdAt(target: HTMLElement | null): string | null {
  const el = target?.closest('[data-suggestion], [data-block-suggestion]') as HTMLElement | null;
  if (!el) return null;
  if (el.dataset.suggestion) return el.dataset.suggestion;
  try {
    return (JSON.parse(el.dataset.blockSuggestion ?? '') as SuggestionAttr).id ?? null;
  } catch {
    return null;
  }
}
