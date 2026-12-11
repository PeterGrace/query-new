import { beforeEach, describe, expect, it, vi } from 'vitest';
import * as Y from 'yjs';

/** mutatePaper: what it stores for an edit, and that it stores nothing for none. */

const h = vi.hoisted(() => ({ state: new Uint8Array() as Uint8Array, appended: [] as Uint8Array[] }));
vi.mock('./sync', () => ({
  readPaperState: vi.fn(async () => ({ update: h.state, seq: 1 })),
  appendUpdate: vi.fn(async ({ update }: { update: Uint8Array }) => {
    h.appended.push(update);
    return h.appended.length + 1;
  }),
}));
vi.mock('./agent-presence', () => ({ announceAgent: vi.fn(async () => {}) }));

const { applyEditsToDoc, applyPaperEdits, mutatePaper, takePapersEditedBy } = await import('./edit');
const { docFromUpdate, docToJSON, jsonToUpdate } = await import('./ydoc');

const input = { paperId: 'p1', orgId: 'o1', mode: 'direct' as const, author: 'query', clientId: 'agent:run-1', runId: 'run-1' };

beforeEach(() => {
  // A paper that had a deletion: a diff against its state vector is never empty.
  const doc = docFromUpdate(jsonToUpdate({ type: 'doc', content: [{ type: 'paragraph', attrs: { id: 'p1' }, content: [{ type: 'text', text: 'Margins rose' }] }] }));
  const text = (doc.getXmlFragment('default').get(0) as Y.XmlElement).get(0) as Y.XmlText;
  text.delete(0, 1);
  h.state = Y.encodeStateAsUpdate(doc);
  h.appended = [];
});

describe('mutatePaper', () => {
  it('appends nothing when nothing changed, though the paper had a deletion', async () => {
    expect(await mutatePaper(input, () => 'untouched')).toEqual({ result: 'untouched', seq: null });
    // Every op failed: no row, no "After query's edits" version.
    const [result] = await applyPaperEdits(input, [{ op: 'replace', find: 'no such text', replace: 'x' }]);
    expect(result.ok).toBe(false);
    expect(h.appended).toHaveLength(0);
  });

  it('appends what an edit changed', async () => {
    const [result] = await applyPaperEdits(input, [{ op: 'replace', find: 'rose', replace: 'fell' }]);
    expect(result.ok).toBe(true);
    expect(h.appended).toHaveLength(1);
    const doc = docFromUpdate(h.state);
    Y.applyUpdate(doc, h.appended[0]);
    expect(JSON.stringify(docToJSON(doc))).toContain('argins fell');
  });

  it('keeps a run in flight past 500 remembered runs, forgetting the one idle longest', async () => {
    const edit = (runId: string) => mutatePaper({ ...input, runId }, (doc) => doc.getMap('settings').set('n', runId));
    await edit('in-flight');
    await edit('idle');
    for (let i = 0; i < 498; i++) await edit(`run-${i}`);
    // Still editing: it moves to the back.
    await edit('in-flight');
    await edit('one-more');
    await edit('two-more');
    expect(takePapersEditedBy('in-flight')).toEqual(['p1']);
    expect(takePapersEditedBy('idle')).toEqual([]);
  });
});

describe('applyEditsToDoc on a code block', () => {
  // A code block takes no marks: a suggestion mark there makes every open editor delete the block.
  const code = () =>
    docFromUpdate(jsonToUpdate({ type: 'doc', content: [{ type: 'codeBlock', attrs: { id: 'c1', language: 'sql' }, content: [{ type: 'text', text: 'SELECT revenue FROM orders' }] }] }));

  it.each([
    ['a replace', { op: 'replace' as const, block_id: 'c1', find: 'revenue', replace: 'margin' }],
    ['a delete of text', { op: 'delete' as const, block_id: 'c1', find: 'revenue' }],
  ])('refuses %s as a suggestion there, and leaves the block unmarked', (_name, op) => {
    const doc = code();
    const [result] = applyEditsToDoc(doc, [op], { ...input, mode: 'suggest' });
    expect(result).toMatchObject({ ok: false, error: expect.stringContaining("can't carry a suggestion") });
    expect(docToJSON(doc).content?.[0]).toMatchObject({ type: 'codeBlock', content: [{ type: 'text', text: 'SELECT revenue FROM orders' }] });
    expect(docToJSON(doc).content?.[0].content?.[0].marks).toBeUndefined();
  });

  it('still suggests on a whole code block, and edits its text directly', () => {
    const doc = code();
    expect(applyEditsToDoc(doc, [{ op: 'delete', block_id: 'c1' }], { ...input, mode: 'suggest' })[0].ok).toBe(true);
    expect(applyEditsToDoc(doc, [{ op: 'replace', block_id: 'c1', find: 'revenue', replace: 'margin' }], input)[0].ok).toBe(true);
    expect(docToJSON(doc).content?.[0]).toMatchObject({ type: 'codeBlock', attrs: { suggestion: { kind: 'delete' } }, content: [{ text: 'SELECT margin FROM orders' }] });
  });
});

describe('applyEditsToDoc delete', () => {
  // The editors' TrailingNode would each add a paragraph of their own: two tabs, two paragraphs.
  it.each([
    ['the last block', ['h1', 'c1'], 'c1', ['heading', 'paragraph']],
    ['the only block', ['c1'], 'c1', ['paragraph']],
  ])('of %s directly leaves the document ending on a paragraph', (_name, ids, target, types) => {
    const block = (id: string) =>
      id === 'c1' ? { type: 'codeBlock', attrs: { id, language: null }, content: [{ type: 'text', text: 'select 1' }] } : { type: 'heading', attrs: { id, level: 1 }, content: [{ type: 'text', text: 'Intro' }] };
    const doc = docFromUpdate(jsonToUpdate({ type: 'doc', content: ids.map(block) }));
    // jsonToUpdate added the trailing paragraph; take it out, as an editor's last block would be.
    const fragment = doc.getXmlFragment('default');
    fragment.delete(fragment.length - 1, 1);
    expect(applyEditsToDoc(doc, [{ op: 'delete', block_id: target }], input)[0].ok).toBe(true);
    expect(docToJSON(doc).content?.map((b) => b.type)).toEqual(types);
  });
});

describe('applyEditsToDoc suggesting', () => {
  const suggest = { ...input, mode: 'suggest' as const };
  const intro = () => docFromUpdate(jsonToUpdate({ type: 'doc', content: [{ type: 'paragraph', attrs: { id: 'p0' }, content: [{ type: 'text', text: 'Intro' }] }, { type: 'paragraph', attrs: { id: 'p-end' } }] }));
  const shape = (doc: Y.Doc) =>
    docToJSON(doc).content!.map((b) => `${b.type}${b.attrs?.suggestion ? '(s)' : ''}${b.type === 'paragraph' && !b.content?.length ? ':EMPTY' : ''}`);

  it('inserts at the end before the trailing empty paragraph, leaving no blank one between blocks', () => {
    const doc = intro();
    expect(shape(doc)).toEqual(['paragraph', 'paragraph:EMPTY']);
    for (const markdown of ['## Churn', '- one\n- two', 'Closing words.']) expect(applyEditsToDoc(doc, [{ op: 'insert', markdown }], suggest)[0].ok).toBe(true);
    expect(shape(doc)).toEqual(['paragraph', 'heading(s)', 'bulletList(s)', 'paragraph(s)', 'paragraph:EMPTY']);
  });

  it('withdraws its own pending insert on a delete, rather than suggesting the deletion of a block nobody accepted', () => {
    const doc = intro();
    const [inserted] = applyEditsToDoc(doc, [{ op: 'insert', markdown: '## Churn\n\nChurn fell.' }], suggest);
    const [heading] = inserted.blockIds!;
    const [deleted] = applyEditsToDoc(doc, [{ op: 'delete', block_id: heading }], suggest);
    expect(deleted).toEqual({ op: 'delete', ok: true });
    // Reject all now drops what is left of the insert; the heading is already gone.
    expect(docToJSON(doc).content!.map((b) => b.content?.[0]?.text ?? '')).toEqual(['Intro', 'Churn fell.', '']);
    expect(docToJSON(doc).content![1].attrs?.suggestion).toMatchObject({ kind: 'insert' });
  });

  it("refuses to delete another author's pending insert, leaving it as suggested", () => {
    const doc = intro();
    const [inserted] = applyEditsToDoc(doc, [{ op: 'insert', markdown: '## Churn' }], { ...suggest, author: 'ana@acme.com' });
    const [deleted] = applyEditsToDoc(doc, [{ op: 'delete', block_id: inserted.blockIds![0] }], suggest);
    expect(deleted).toMatchObject({ ok: false, error: expect.stringContaining("another author's or run's suggested insert") });
    expect(docToJSON(doc).content![1]).toMatchObject({ type: 'heading', attrs: { suggestion: { kind: 'insert', author: 'ana@acme.com' } } });
  });

  it("refuses to withdraw another run's pending insert, though both are query's", () => {
    const doc = intro();
    const [inserted] = applyEditsToDoc(doc, [{ op: 'insert', markdown: '## Churn' }], { ...suggest, runId: 'run-a' });
    const [deleted] = applyEditsToDoc(doc, [{ op: 'delete', block_id: inserted.blockIds![0] }], { ...suggest, runId: 'run-b' });
    expect(deleted).toMatchObject({ ok: false, error: expect.stringContaining("another author's or run's suggested insert") });
    expect(docToJSON(doc).content![1]).toMatchObject({ type: 'heading', attrs: { suggestion: { kind: 'insert', runId: 'run-a' } } });
  });

  it('moves a repeated replace of the same text on to its next occurrence, then says it is already suggested', () => {
    const doc = docFromUpdate(jsonToUpdate({ type: 'doc', content: [{ type: 'paragraph', attrs: { id: 'p1' }, content: [{ type: 'text', text: 'Revenue grew and costs grew.' }] }] }));
    const op = { op: 'replace' as const, block_id: 'p1', find: 'grew', replace: 'fell' };
    const [first, second, third] = applyEditsToDoc(doc, [op, op, op], suggest);
    expect([first.ok, second.ok]).toEqual([true, true]);
    expect(third).toMatchObject({ ok: false, error: expect.stringContaining('already suggested for deletion') });
    const nodes = docToJSON(doc).content![0].content!.map((n) => `${n.marks?.map((m) => (m.type === 'suggestionDelete' ? '-' : '+')).join('') ?? ''}${n.text}`);
    // Accept all gives "Revenue fell and costs fell.", not "Revenue fellfell and costs grew."
    expect(nodes).toEqual(['Revenue ', '-grew', '+fell', ' and costs ', '-grew', '+fell', '.']);
  });

  it('moves a repeated delete of the same text on to its next occurrence', () => {
    const doc = docFromUpdate(jsonToUpdate({ type: 'doc', content: [{ type: 'paragraph', attrs: { id: 'p1' }, content: [{ type: 'text', text: 'very very good' }] }] }));
    const op = { op: 'delete' as const, block_id: 'p1', find: 'very ' };
    expect(applyEditsToDoc(doc, [op, op], suggest).map((r) => r.ok)).toEqual([true, true]);
    expect(docToJSON(doc).content![0].content!.map((n) => `${n.marks?.length ? '-' : ''}${n.text}`)).toEqual(['-very ', '-very ', 'good']);
  });

  it("refuses to suggest inside another suggestion's pending insert: rejecting that one alone would leave a fragment", () => {
    const doc = docFromUpdate(jsonToUpdate({ type: 'doc', content: [{ type: 'paragraph', attrs: { id: 'p1' }, content: [{ type: 'text', text: 'Revenue grew fast.' }] }] }));
    expect(applyEditsToDoc(doc, [{ op: 'replace', block_id: 'p1', find: 'grew', replace: 'fell' }], { ...suggest, runId: 'run-a' })[0].ok).toBe(true);
    const before = JSON.stringify(docToJSON(doc));
    const [result] = applyEditsToDoc(doc, [{ op: 'replace', block_id: 'p1', find: 'fell', replace: 'plunged' }], { ...suggest, runId: 'run-b' });
    expect(result).toMatchObject({ ok: false, error: expect.stringContaining('overlaps a pending suggestion') });
    expect(JSON.stringify(docToJSON(doc))).toBe(before);
  });

  it('says text is already suggested for deletion only when all of it is', () => {
    const doc = docFromUpdate(jsonToUpdate({ type: 'doc', content: [{ type: 'paragraph', attrs: { id: 'p1' }, content: [{ type: 'text', text: 'Revenue grew fast.' }] }] }));
    expect(applyEditsToDoc(doc, [{ op: 'delete', block_id: 'p1', find: 'grew' }], suggest)[0].ok).toBe(true);
    const [result] = applyEditsToDoc(doc, [{ op: 'replace', block_id: 'p1', find: 'grew fast', replace: 'fell' }], suggest);
    expect(result.ok).toBe(false);
    expect(result.error).toContain('overlaps a pending suggestion');
    expect(result.error).not.toContain('already suggested for deletion');
  });
});

describe('applyEditsToDoc replace, directly', () => {
  const mark = (type: string, attrs: Record<string, unknown>) => ({ type, attrs });
  const paragraph = (marks: Array<{ type: string; attrs?: Record<string, unknown> }>, attrs: Record<string, unknown> = {}) =>
    docFromUpdate(
      jsonToUpdate({
        type: 'doc',
        content: [{ type: 'paragraph', attrs: { id: 'p1', ...attrs }, content: [{ type: 'text', text: 'Revenue ' }, { type: 'text', text: 'rose 4%', marks }] }],
      }),
    );

  it("doesn't carry a comment mark onto the new text", () => {
    const doc = paragraph([{ type: 'bold' }, mark('comment', { threadId: 't1' })]);
    expect(applyEditsToDoc(doc, [{ op: 'replace', block_id: 'p1', find: 'rose', replace: 'fell' }], input)[0].ok).toBe(true);
    const [, replaced] = docToJSON(doc).content![0].content!;
    expect(replaced).toEqual({ type: 'text', text: 'fell', marks: [{ type: 'bold' }] });
  });

  it.each([
    ['text query suggested', () => paragraph([mark('suggestionInsert', { id: 's1', author: 'query', runId: null })])],
    ['a block query suggested', () => paragraph([], { suggestion: { id: 's1', kind: 'insert', author: 'query', runId: null } })],
  ])('refuses inside %s: a Reject would leave the edit as a fragment, or take it with the block', (_name, doc) => {
    const d = doc();
    const before = JSON.stringify(docToJSON(d));
    const [result] = applyEditsToDoc(d, [{ op: 'replace', block_id: 'p1', find: 'rose', replace: 'fell' }], input);
    expect(result).toMatchObject({ ok: false, error: expect.stringContaining('in a pending suggestion') });
    expect(JSON.stringify(docToJSON(d))).toBe(before);
  });

  it('replaces a later occurrence outside the pending suggestion the first one is in', () => {
    const doc = docFromUpdate(
      jsonToUpdate({
        type: 'doc',
        content: [
          {
            type: 'paragraph',
            attrs: { id: 'p1' },
            content: [
              { type: 'text', text: 'Q3 revenue', marks: [mark('suggestionDelete', { id: 's1', author: 'query', runId: null })] },
              { type: 'text', text: ' rose; Q3 churn fell.' },
            ],
          },
        ],
      }),
    );
    const [result] = applyEditsToDoc(doc, [{ op: 'replace', block_id: 'p1', find: 'Q3', replace: 'Q4' }], input);
    expect(result.ok).toBe(true);
    expect(docToJSON(doc).content![0].content!.map((n) => n.text).join('')).toBe('Q3 revenue rose; Q4 churn fell.');
  });
});
