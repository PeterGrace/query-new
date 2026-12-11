import { describe, expect, it } from 'vitest';
import { findOccurrence, orphanThreadIds, selectionAnchor } from './comment-anchor';
import type * as Y from 'yjs';
import { docFromUpdate, docToJSON, formatMatch, jsonToUpdate, paperSchema, topLevelBlocks } from './ydoc';
import type { PMNode } from './types';

// The editor picks the anchor on a ProseMirror document; the server finds it
// again in the Yjs one. Both are built from the same JSON here, so a selection
// must come back as the same text, the same copy of it.

const json: PMNode = {
  type: 'doc',
  content: [
    {
      type: 'paragraph',
      attrs: { id: 'p1' },
      content: [
        { type: 'text', text: 'Revenue grew. ' },
        { type: 'text', text: 'Revenue', marks: [{ type: 'bold' }] },
        { type: 'text', text: ' fell.' },
        { type: 'hardBreak' },
        { type: 'text', text: 'Revenue rose.' },
      ],
    },
    { type: 'bulletList', attrs: { id: 'l1' }, content: [{ type: 'listItem', content: [{ type: 'paragraph', content: [{ type: 'text', text: 'Revenue in a list' }] }] }] },
  ],
};

/** The text the server marks for a selection, with its block and the marks on it. */
function markSelection(from: number, to: number) {
  const anchor = selectionAnchor(paperSchema().nodeFromJSON(json), from, to);
  if (!anchor) return null;
  const doc = docFromUpdate(jsonToUpdate(json));
  const match = findOccurrence(doc, anchor.quote, anchor.blockId, anchor.occurrence, anchor.context!);
  if (!match) return null;
  formatMatch(match, { type: 'comment', attrs: { threadId: 't1' } });
  return { anchor, marked: markedText(doc) };
}

/** The text marked with thread t1, by block. */
function markedText(doc: Y.Doc) {
  const marked: Array<{ block: string; text: string; marks: string[] }> = [];
  for (const block of docToJSON(doc).content ?? []) {
    const walk = (node: PMNode) => {
      if (node.type === 'text' && node.marks?.some((m) => m.type === 'comment' && m.attrs?.threadId === 't1')) {
        marked.push({ block: String(block.attrs?.id), text: node.text ?? '', marks: node.marks.map((m) => m.type) });
      }
      node.content?.forEach(walk);
    };
    walk(block);
  }
  return marked;
}

describe('comment anchors', () => {
  it('marks the selected copy of a repeated phrase, not the first', () => {
    // "Revenue grew. " is 1-15, the bold "Revenue" 15-22.
    const result = markSelection(15, 22);
    expect(result?.anchor).toEqual({ quote: 'Revenue', blockId: 'p1', occurrence: 1, context: { before: 'Revenue grew. ', after: ' fell.' } });
    expect(result?.marked).toEqual([{ block: 'p1', text: 'Revenue', marks: ['bold', 'comment'] }]);
  });

  it('counts matches across the runs a line break splits', () => {
    // After the hard break at 28.
    const result = markSelection(29, 36);
    expect(result?.anchor).toEqual({ quote: 'Revenue', blockId: 'p1', occurrence: 2, context: { before: '', after: ' rose.' } });
    expect(result?.marked).toEqual([{ block: 'p1', text: 'Revenue', marks: ['comment'] }]);
  });

  it('clips a selection across a line break to the run it starts in', () => {
    const result = markSelection(22, 36);
    expect(result?.anchor).toMatchObject({ quote: ' fell.', blockId: 'p1', occurrence: 0 });
    expect(result?.marked.map((m) => m.text).join('')).toBe(' fell.');
  });

  it('anchors inside a nested block by its top-level block', () => {
    // bulletList 43, listItem 44, paragraph 45, text from 46.
    const result = markSelection(46, 53);
    expect(result?.anchor).toMatchObject({ quote: 'Revenue', blockId: 'l1', occurrence: 0 });
    expect(result?.marked).toEqual([{ block: 'l1', text: 'Revenue', marks: ['comment'] }]);
  });

  it('finds nothing once the text is gone', () => {
    const doc = docFromUpdate(jsonToUpdate(json));
    expect(findOccurrence(doc, 'Revenue', 'p1', 3, { before: '', after: ' sank.' })).toBeNull();
    expect(findOccurrence(doc, 'Profit', null, 0, { before: '', after: '' })).toBeNull();
  });
});

describe('comment anchors on a paper edited meanwhile', () => {
  const clauses: PMNode = { type: 'doc', content: [{ type: 'paragraph', attrs: { id: 'p1' }, content: [{ type: 'text', text: 'Revenue A. Revenue B. Revenue C.' }] }] };

  /** The anchor for [from, to) in `clauses`, posted after `edit` changed the server's copy. */
  function markAfter(from: number, to: number, edit: (text: Y.XmlText) => void, json = clauses) {
    const anchor = selectionAnchor(paperSchema().nodeFromJSON(json), from, to)!;
    const doc = docFromUpdate(jsonToUpdate(json));
    edit(topLevelBlocks(doc)[0].get(0) as Y.XmlText);
    const match = findOccurrence(doc, anchor.quote, anchor.blockId, anchor.occurrence, anchor.context!);
    if (match) formatMatch(match, { type: 'comment', attrs: { threadId: 't1' } });
    return { anchor, marked: markedText(doc) };
  }

  it('leaves the thread unanchored when a deletion before it shifts the count, rather than marking the next copy', () => {
    // The second "Revenue" (12-19); the first clause is deleted before the POST lands.
    const { anchor, marked } = markAfter(12, 19, (text) => text.delete(0, 'Revenue A. '.length));
    expect(anchor).toMatchObject({ quote: 'Revenue', occurrence: 1 });
    // The count alone would mark "Revenue C.".
    expect(marked).toEqual([]);
  });

  it('still finds the selected copy when an edit farther away shifts the count', () => {
    const text = 'Revenue fell in the north, and in most of the south. Revenue B.';
    const json: PMNode = { type: 'doc', content: [{ type: 'paragraph', attrs: { id: 'p1' }, content: [{ type: 'text', text }] }] };
    const at = text.lastIndexOf('Revenue') + 1;
    // The first "Revenue" is deleted, more than ANCHOR_CONTEXT_CHARS before the selected one.
    const { anchor, marked } = markAfter(at, at + 7, (run) => run.delete(0, 'Revenue '.length), json);
    expect(anchor).toMatchObject({ quote: 'Revenue', occurrence: 1 });
    expect(marked).toEqual([{ block: 'p1', text: 'Revenue', marks: ['comment'] }]);
  });

  it('marks nothing when the text right around the selection changed', () => {
    const { marked } = markAfter(12, 19, (text) => text.insert('Revenue A. Revenue B'.length, '+'));
    expect(marked).toEqual([]);
  });
});

describe('comment anchors near a code block', () => {
  // A code block takes no marks: one there makes every open editor delete the block.
  const withCode: PMNode = {
    type: 'doc',
    content: [
      { type: 'paragraph', attrs: { id: 'p1' }, content: [{ type: 'text', text: 'Revenue by month' }] },
      { type: 'codeBlock', attrs: { id: 'c1', language: 'sql' }, content: [{ type: 'text', text: 'SELECT revenue FROM orders' }] },
    ],
  };

  it('gives a selection inside a code block no anchor, so the server marks nothing', () => {
    // paragraph 0-18, codeBlock from 18, its text from 19.
    expect(selectionAnchor(paperSchema().nodeFromJSON(withCode), 26, 33)).toBeNull();
  });

  it("never matches a code block's text, even posted by hand, and the block survives", () => {
    const doc = docFromUpdate(jsonToUpdate(withCode));
    expect(findOccurrence(doc, 'revenue', 'c1', 0, { before: 'SELECT ', after: ' FROM orders' })).toBeNull();
    expect(findOccurrence(doc, 'revenue', null, 0, { before: 'SELECT ', after: ' FROM orders' })).toBeNull();
    expect(docToJSON(doc).content?.map((b) => b.type)).toEqual(['paragraph', 'codeBlock', 'paragraph']);
  });
});

describe('orphanThreadIds', () => {
  it('names the marked threads the paper has no thread for, not replies or existing threads', () => {
    const comments = [
      { id: 't1', parent_id: null },
      { id: 'r1', parent_id: 't1' },
    ];
    expect(orphanThreadIds(['t1', 'gone', 'r1'], comments)).toEqual(['gone', 'r1']);
    expect(orphanThreadIds([], comments)).toEqual([]);
  });
});
