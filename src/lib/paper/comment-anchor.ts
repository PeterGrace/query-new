import * as Y from 'yjs';
import type { Node as ProseMirrorNode } from '@tiptap/pm/model';
import { runAllowsMark, topLevelBlocks, type TextMatch } from './ydoc';

// A new thread's anchor, picked in the editor and marked on the server (a
// viewer can't write to the document). The quote is found again as the
// occurrence-th match in its block's text runs, counted the same way on both
// sides, so the selected copy of a repeated phrase is the one marked. The
// document can change before the POST lands, shifting the count: the text
// around the selection must still be there, else the thread stays unanchored.

/** As much of quoted_text as is stored. */
export const MAX_QUOTE_CHARS = 500;

/** Text kept on each side of the selection, within its run. */
export const ANCHOR_CONTEXT_CHARS = 32;

export interface AnchorContext {
  /** Up to ANCHOR_CONTEXT_CHARS of the run before the quote (less only at the run's start). */
  before: string;
  /** The same after it. */
  after: string;
}

export interface ThreadAnchor {
  quote: string;
  /** The top-level block the selection starts in. */
  blockId: string | null;
  /** Which match of `quote` in that block. */
  occurrence: number;
  /** Null when the selection isn't in one run: nothing to verify, so nothing is marked. */
  context: AnchorContext | null;
}

function contextAt(text: string, index: number, length: number): AnchorContext {
  return { before: text.slice(Math.max(0, index - ANCHOR_CONTEXT_CHARS), index), after: text.slice(index + length, index + length + ANCHOR_CONTEXT_CHARS) };
}

interface Run {
  from: number;
  text: string;
}

/**
 * A node's text runs as y-prosemirror stores them: consecutive text nodes,
 * split by any other inline node. Not a code block's: its text takes no comment mark.
 */
function editorRuns(node: ProseMirrorNode, start: number, out: Run[]): void {
  if (node.isTextblock) {
    if (!node.type.allowsMarkType(node.type.schema.marks.comment)) return;
    let run: Run | null = null;
    node.forEach((child, offset) => {
      if (!child.isText) {
        run = null;
        return;
      }
      if (!run) out.push((run = { from: start + offset, text: '' }));
      run.text += child.text;
    });
    return;
  }
  node.forEach((child, offset) => {
    if (!child.isLeaf) editorRuns(child, start + offset + 1, out);
  });
}

/**
 * The selection's anchor: its text within the one run it starts in (a match
 * can't span a line break or an image), and which match of it that is.
 */
export function selectionAnchor(doc: ProseMirrorNode, from: number, to: number): ThreadAnchor | null {
  const $from = doc.resolve(from);
  if ($from.depth < 1) return null;
  // In a code block: nothing there can be marked, so the thread keeps only its quote.
  if ($from.parent.isTextblock && !$from.parent.type.allowsMarkType(doc.type.schema.marks.comment)) return null;
  const blockStart = $from.before(1);
  const block = doc.nodeAt(blockStart);
  if (!block) return null;
  const runs: Run[] = [];
  editorRuns(block, blockStart + 1, runs);
  const run = runs.find((r) => r.from + r.text.length > from);
  if (!run || run.from >= to) return null;
  const start = Math.max(from, run.from);
  const quote = run.text.slice(start - run.from, Math.min(to, run.from + run.text.length) - run.from).slice(0, MAX_QUOTE_CHARS);
  if (!quote) return null;
  let occurrence = 0;
  for (const r of runs) {
    for (let i = r.text.indexOf(quote); i !== -1; i = r.text.indexOf(quote, i + 1)) {
      if (r.from + i >= start) return { quote, blockId: (block.attrs.id as string | null) ?? null, occurrence, context: contextAt(r.text, i, quote.length) };
      occurrence++;
    }
  }
  return null;
}

/** As ydoc.ts's textRuns and runString. */
function storedRuns(el: Y.XmlElement): Y.XmlText[] {
  const runs: Y.XmlText[] = [];
  for (const child of el.toArray()) {
    if (child instanceof Y.XmlText) runs.push(child);
    else if (child instanceof Y.XmlElement) runs.push(...storedRuns(child));
  }
  return runs;
}

function runString(run: Y.XmlText): string {
  return (run.toDelta() as Array<{ insert: unknown }>).map((d) => (typeof d.insert === 'string' ? d.insert : '\uFFFC')).join('');
}

/**
 * Threads the document marks but the paper has no thread for: deleting a
 * thread at the paper's size cap leaves its mark (the edit is refused). The
 * page draws these as plain text and opens nothing from them.
 */
export function orphanThreadIds(markedIds: readonly string[], comments: ReadonlyArray<{ id: string; parent_id: string | null }>): string[] {
  const threads = new Set(comments.filter((c) => !c.parent_id).map((c) => c.id));
  return markedIds.filter((id) => !threads.has(id));
}

/** Removes a thread's comment marks (it was deleted); whether there were any. */
export function unmarkThread(doc: Y.Doc, threadId: string): boolean {
  let found = false;
  for (const block of topLevelBlocks(doc)) {
    for (const run of storedRuns(block)) {
      // Collected first: formatting splits the delta being read.
      const spans: Array<[number, number, string]> = [];
      let offset = 0;
      for (const d of run.toDelta() as Array<{ insert: unknown; attributes?: Record<string, unknown> }>) {
        const length = typeof d.insert === 'string' ? d.insert.length : 1;
        for (const [key, value] of Object.entries(d.attributes ?? {})) {
          // Overlapping threads are stored under comment--<hash> keys.
          if (/^comment(--|$)/.test(key) && (value as { threadId?: unknown } | null)?.threadId === threadId) spans.push([offset, length, key]);
        }
        offset += length;
      }
      for (const [index, length, key] of spans) run.format(index, length, { [key]: null });
      found ||= spans.length > 0;
    }
  }
  return found;
}

/**
 * The selected match of `find` in the block (anywhere, without one): the
 * occurrence-th, as selectionAnchor counted it, when the text around it is
 * still the selection's; else the one match with that text around it (an
 * edit elsewhere shifted the count). Null when neither is there. Text that
 * can't carry a comment mark (a code block's) is skipped, as selectionAnchor does.
 */
export function findOccurrence(doc: Y.Doc, find: string, blockId: string | null, occurrence: number, context: AnchorContext): TextMatch | null {
  if (!find) return null;
  const blocks = blockId ? topLevelBlocks(doc).filter((b) => b.getAttribute('id') === blockId) : topLevelBlocks(doc);
  let n = 0;
  const same: TextMatch[] = [];
  for (const block of blocks) {
    for (const run of storedRuns(block)) {
      if (!runAllowsMark(run, 'comment')) continue;
      const text = runString(run);
      for (let i = text.indexOf(find); i !== -1; i = text.indexOf(find, i + 1)) {
        const around = contextAt(text, i, find.length);
        if (around.before !== context.before || around.after !== context.after) {
          n++;
          continue;
        }
        const match = { run, index: i, length: find.length };
        if (n++ === occurrence) return match;
        same.push(match);
      }
    }
  }
  return same.length === 1 ? same[0] : null;
}
