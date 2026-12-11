import { describe, expect, it } from 'vitest';
import * as Y from 'yjs';
import { markdownToBlocks, paperToMarkdown } from './markdown';
import { PAPER_BLOCK_TYPES } from './extensions';
import type { PMNode } from './types';
import { blockIndexById, canonicalJSON, docFromUpdate, docToJSON, findText, formatMatch, fragmentOf, insertAfterMatch, insertBlocks, jsonToUpdate, plainText, setBlockSuggestion, topLevelBlocks, updateSanitizer } from './ydoc';

describe('paper ydoc', () => {
  it('round-trips Markdown through a Yjs document', () => {
    const blocks = markdownToBlocks('# Revenue\n\nGrew **12%** in [Q3](https://x.y).\n\n- one\n\ntext\n\n- [ ] two\n\n| a | b |\n|---|---|\n| 1 | 2 |');
    const doc = docFromUpdate(jsonToUpdate({ type: 'doc', content: blocks }));
    const json = docToJSON(doc);
    // Ending on a table, it gets the empty paragraph the editor would otherwise add on open.
    expect(json.content?.map((b) => b.type)).toEqual(['heading', 'paragraph', 'bulletList', 'paragraph', 'taskList', 'table', 'paragraph']);
    // Every top-level block got an id the agent can name.
    expect(json.content?.every((b) => typeof b.attrs?.id === 'string' && b.attrs.id.length > 0)).toBe(true);
    const md = paperToMarkdown(json);
    expect(md).toContain('# Revenue');
    expect(md).toContain('**12%**');
    expect(md).toContain('[Q3](https://x.y)');
    expect(md).toContain('| 1 | 2 |');
    expect(plainText(json)).toContain('Grew 12% in Q3.');
  });

  // The editor's UniqueID gives nested blocks ids too: the first editor to open the paper stored them, as its own edit.
  it('gives nested blocks ids, as the editor would', () => {
    const json = docToJSON(docFromUpdate(jsonToUpdate({ type: 'doc', content: markdownToBlocks('- one\n  - nested\n\n> quoted\n\n| a |\n| --- |\n| 1 |') })));
    const missing: string[] = [];
    const visit = (node: PMNode) => {
      if ((PAPER_BLOCK_TYPES as readonly string[]).includes(node.type) && !node.attrs?.id) missing.push(node.type);
      node.content?.forEach(visit);
    };
    json.content?.forEach(visit);
    expect(missing).toEqual([]);
  });

  it('suggests a replacement that merges with a concurrent edit', () => {
    const base = jsonToUpdate({ type: 'doc', content: markdownToBlocks('Revenue grew fast this quarter.') });
    const server = docFromUpdate(base);
    const person = docFromUpdate(base);
    const [block] = topLevelBlocks(server);
    const id = String(block.getAttribute('id'));

    // The person types at the end while the agent suggests a change.
    const personText = topLevelBlocks(person)[0].get(0) as Y.XmlText;
    personText.insert(personText.length, ' Nice.');

    const before = Y.encodeStateVector(server);
    const match = findText(server, 'fast', id)!;
    expect(match).not.toBeNull();
    const attrs = { id: 's1', author: 'query', runId: null };
    formatMatch(match, { type: 'suggestionDelete', attrs });
    insertAfterMatch(match, 'by 12%', { type: 'suggestionInsert', attrs });
    const agentUpdate = Y.encodeStateAsUpdate(server, before);

    Y.applyUpdate(person, agentUpdate);
    const md = paperToMarkdown(docToJSON(person), { annotations: true });
    expect(md).toBe('Revenue grew {-fast-}{+by 12%+} this quarter. Nice.');
  });

  it('drops deleted text when re-encoded, as readers get the state', () => {
    // The readPaperState / compactPaper re-encode: merged rows keep deleted content.
    const doc = new Y.Doc();
    const text = doc.getText('t');
    const updates: Uint8Array[] = [];
    doc.on('update', (u: Uint8Array) => updates.push(u));
    text.insert(0, 'public ');
    text.insert(7, 'SECRET-TOKEN');
    text.delete(7, 12);
    const merged = Y.mergeUpdates(updates);
    const has = (u: Uint8Array) => Buffer.from(u).includes('SECRET-TOKEN');
    expect(has(merged)).toBe(true);
    const reencoded = Y.encodeStateAsUpdate(docFromUpdate(merged));
    expect(has(reencoded)).toBe(false);
    expect(docFromUpdate(reencoded).getText('t').toString()).toBe('public ');
  });

  it('relays a batch that inserted then deleted text without that text', () => {
    const state = jsonToUpdate({ type: 'doc', content: markdownToBlocks('Public text') });
    // An editor types a secret and deletes it within one 30 ms batch.
    const editor = docFromUpdate(state);
    const updates: Uint8Array[] = [];
    editor.on('update', (u: Uint8Array) => updates.push(u));
    insertBlocks(editor, markdownToBlocks('SECRET'), 1);
    fragmentOf(editor).delete(1, 1);
    insertBlocks(editor, markdownToBlocks('Kept'), 1);
    const batch = Y.mergeUpdates(updates);
    const has = (u: Uint8Array) => Buffer.from(u).includes('SECRET');
    expect(has(batch)).toBe(true);

    const sanitizer = updateSanitizer(state);
    const relayed = sanitizer.sanitize(batch)!;
    sanitizer.destroy();
    expect(has(relayed)).toBe(false);
    const viaRaw = docFromUpdate(state);
    Y.applyUpdate(viaRaw, batch);
    const viaSanitized = docFromUpdate(state);
    Y.applyUpdate(viaSanitized, relayed);
    expect(docToJSON(viaSanitized)).toEqual(docToJSON(viaRaw));
    expect(plainText(docToJSON(viaSanitized))).toContain('Kept');
    expect(Y.encodeStateVector(viaSanitized)).toEqual(Y.encodeStateVector(viaRaw));
  });

  it('relays an update that arrives before the one it depends on once that one arrives', () => {
    const state = jsonToUpdate({ type: 'doc', content: markdownToBlocks('Start') });
    const editor = docFromUpdate(state);
    const updates: Uint8Array[] = [];
    editor.on('update', (u: Uint8Array) => updates.push(u));
    insertBlocks(editor, markdownToBlocks('First'), 1);
    insertBlocks(editor, markdownToBlocks('Second'), 2);
    const sanitizer = updateSanitizer(state);
    expect(sanitizer.sanitize(updates[1])).toBeNull();
    const both = sanitizer.sanitize(updates[0])!;
    sanitizer.destroy();
    const reader = docFromUpdate(state);
    Y.applyUpdate(reader, both);
    expect(docToJSON(reader)).toEqual(docToJSON(editor));
  });

  it('compares content by value whatever the key order (jsonb reorders keys)', () => {
    expect(canonicalJSON({ b: 1, a: [{ y: 2, x: null }] })).toBe(canonicalJSON({ a: [{ x: null, y: 2 }], b: 1 }));
    expect(canonicalJSON({ a: { kind: 'chart', rows: 3 } })).not.toBe(canonicalJSON({ a: { kind: 'chart', rows: 4 } }));
  });

  it('inserts suggested blocks after a block', () => {
    const doc = docFromUpdate(jsonToUpdate({ type: 'doc', content: markdownToBlocks('One\n\nTwo') }));
    const firstId = String(topLevelBlocks(doc)[0].getAttribute('id'));
    const ids = insertBlocks(doc, markdownToBlocks('## Added'), blockIndexById(doc, firstId) + 1);
    setBlockSuggestion(topLevelBlocks(doc)[1], { id: 's2', kind: 'insert', author: 'query' });
    const json = docToJSON(doc);
    expect(json.content?.map((b) => plainText(b))).toEqual(['One', 'Added', 'Two']);
    expect(json.content?.[1].attrs?.id).toBe(ids[0]);
    expect(json.content?.[1].attrs?.suggestion).toEqual({ id: 's2', kind: 'insert', author: 'query' });
  });
});

describe('paper ydoc data block payloads', () => {
  it('flags a malformed dataBlock payload written raw into the Y doc, keeping it', () => {
    const chart = { type: 'bar', data: [{ m: 'Jan', n: 1 }], xAxis: 'm', yAxis: 'n', title: 'ARR' };
    const doc = docFromUpdate(jsonToUpdate({ type: 'doc', content: [
      { type: 'dataBlock', attrs: { kind: 'story', payload: { kind: 'callout', tone: 'insight', body: 'ok' } } },
      { type: 'dataBlock', attrs: { kind: 'chart', payload: chart } },
    ] }));
    // As an editor's /sync update could: any JSON, unchecked.
    topLevelBlocks(doc)[0].setAttribute('payload', { kind: 'kpis' } as unknown as string);
    const json = docToJSON(doc);
    expect(json.content?.[0].attrs).toMatchObject({ kind: 'story', payload: { kind: 'kpis' }, unreadable: true });
    expect(json.content?.[1].attrs).toMatchObject({ kind: 'chart', payload: chart });
    expect(json.content?.[1].attrs).not.toHaveProperty('unreadable');
    expect(() => paperToMarkdown(json, { blockIds: true, annotations: true })).not.toThrow();
    expect(paperToMarkdown(json)).toContain('_[unreadable block]_');
    expect(() => plainText(json)).not.toThrow();
  });

  it.each([
    ['an object String() throws on', { toString: 1 }],
    ['an array', ['a']],
  ])('reads a raw data block title that is %s as no title, for the search text, compaction and versions', (_what, title) => {
    const doc = docFromUpdate(jsonToUpdate({ type: 'doc', content: [{ type: 'dataBlock', attrs: { kind: 'table', title: 'ok', payload: null } }, { type: 'paragraph', content: [{ type: 'text', text: 'Body' }] }] }));
    topLevelBlocks(doc)[0].setAttribute('title', title as unknown as string);
    const json = docToJSON(doc);
    expect(plainText(json)).toBe('\nBody');
    // A payload title stands in, as before.
    topLevelBlocks(doc)[0].setAttribute('payload', { columns: [], rows: [], rowCount: 0, title: 'From payload' } as unknown as string);
    expect(plainText(docToJSON(doc))).toBe('[From payload]\nBody');
  });

  it('reads the blocks it can of a fragment holding a Y.XmlText of its own, a hand-made update', () => {
    const doc = docFromUpdate(jsonToUpdate({ type: 'doc', content: [{ type: 'paragraph', attrs: { id: 'p1' }, content: [{ type: 'text', text: 'Revenue' }] }] }));
    fragmentOf(doc).insert(1, [new Y.XmlText('raw')]);
    expect(docToJSON(doc).content?.map((b) => [b.type, b.attrs?.id])).toEqual([['paragraph', 'p1']]);
  });

  it('reads a BigInt attribute as a string, for versions and canonicalJSON, leaving the document as it is', () => {
    const doc = docFromUpdate(jsonToUpdate({ type: 'doc', content: [{ type: 'dataBlock', attrs: { kind: 'table', payload: null } }] }));
    const [block] = topLevelBlocks(doc);
    block.setAttribute('refreshedAt', BigInt(10) as unknown as string);
    block.setAttribute('payload', { columns: ['n'], rows: [{ n: BigInt(2) }], rowCount: 1 } as unknown as string);
    const json = docToJSON(doc);
    expect(json.content?.[0].attrs).toMatchObject({ refreshedAt: '10', payload: { rows: [{ n: '2' }] } });
    expect(() => canonicalJSON(json)).not.toThrow();
    expect(canonicalJSON(BigInt(1))).toBe('"1"');
    expect((block.getAttribute('payload') as unknown as { rows: Array<{ n: unknown }> }).rows[0].n).toBe(BigInt(2));
  });
});

