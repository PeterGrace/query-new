import { describe, expect, it } from 'vitest';
import * as Y from 'yjs';
import { assertPaperStructure, MAX_NEW_CLIENTS, MAX_PAPER_STRUCTS, OVER_CAP_HEADROOM, PaperStructureError, PaperTooLargeError } from './structure';
import { jsonToUpdate } from './ydoc';

const empty = Y.encodeStateAsUpdate(new Y.Doc());

function client(id: number): Uint8Array {
  const doc = new Y.Doc();
  doc.clientID = id;
  doc.getMap('m').set(String(id), id);
  const update = Y.encodeStateAsUpdate(doc);
  doc.destroy();
  return update;
}

describe('paper structural admission', () => {
  it('leaves ample room for 5,000 paragraphs and 100 collaborators', () => {
    const paper = jsonToUpdate({ type: 'doc', content: Array.from({ length: 5_000 }, () => ({ type: 'paragraph', content: [{ type: 'text', text: 'A normal paragraph of a large paper.' }] })) });
    expect(Y.decodeUpdate(paper).structs).toHaveLength(20_000);
    const updates = Array.from({ length: 100 }, (_, i) => client(i + 1));
    expect(() => assertPaperStructure(paper, Y.mergeUpdates(updates))).not.toThrow();
  });

  it('accepts the struct limit and rejects one more, including pending dependencies', () => {
    const doc = new Y.Doc();
    doc.clientID = 1;
    const map = doc.getMap('m');
    doc.transact(() => {
      for (let i = 0; i < MAX_PAPER_STRUCTS; i++) map.set(String(i), i);
    });
    const state = Y.encodeStateAsUpdate(doc);
    expect(() => assertPaperStructure(empty, state)).not.toThrow();
    const before = Y.encodeStateVector(doc);
    map.set('extra', true);
    const diff = Y.encodeStateAsUpdate(doc, before);
    expect(() => assertPaperStructure(state, diff)).toThrow(PaperStructureError);
    // Applying this tail alone holds all its structs pending. Count them anyway.
    const first = new Y.Doc();
    first.clientID = 2;
    first.getArray('a').push([new Y.Map()]);
    const vector = Y.encodeStateVector(first);
    first.getArray<Y.Map<number>>('a').get(0).set('pending', 1);
    expect(() => assertPaperStructure(state, Y.encodeStateAsUpdate(first, vector))).toThrow(PaperStructureError);
    // A delete-set-only client holds no struct but persists as a pending delete: it is charged one.
    const deleter = new Y.Doc();
    deleter.clientID = 3;
    deleter.getMap('m').set('gone', 1);
    const known = Y.encodeStateVector(deleter);
    deleter.getMap('m').delete('gone');
    const deleteOnly = Y.encodeStateAsUpdate(deleter, known);
    expect(Y.decodeUpdate(deleteOnly).structs).toHaveLength(0);
    expect(() => assertPaperStructure(state, deleteOnly)).toThrow(PaperStructureError);
    deleter.destroy();
    first.destroy();
    doc.destroy();
  }, 30_000);

  it('keeps a paper stored over the cap editable within the headroom', () => {
    const doc = new Y.Doc();
    doc.clientID = 1;
    const map = doc.getMap('m');
    doc.transact(() => {
      for (let i = 0; i <= MAX_PAPER_STRUCTS; i++) map.set(String(i), i);
    });
    const state = Y.encodeStateAsUpdate(doc);
    const before = Y.encodeStateVector(doc);
    map.set('edit', 1);
    map.delete('0');
    expect(() => assertPaperStructure(state, Y.encodeStateAsUpdate(doc, before))).not.toThrow();
    doc.transact(() => {
      for (let i = 0; i < OVER_CAP_HEADROOM; i++) map.set(`more-${i}`, i);
    });
    expect(() => assertPaperStructure(state, Y.encodeStateAsUpdate(doc, before))).toThrow(PaperStructureError);
    doc.destroy();
  }, 60_000);

  it('keeps accepting new clients on a paper that already has many, since ids are never dropped', () => {
    const state = Y.mergeUpdates(Array.from({ length: MAX_NEW_CLIENTS + 1 }, (_, i) => client(i + 1)));
    expect(() => assertPaperStructure(state, client(1))).not.toThrow();
    expect(() => assertPaperStructure(state, client(MAX_NEW_CLIENTS + 2))).not.toThrow();
  });

  it('rejects one edit that adds more new clients than the cap', () => {
    const fresh = (from: number, n: number) => Y.mergeUpdates(Array.from({ length: n }, (_, i) => client(from + i)));
    const state = fresh(1, 10);
    expect(() => assertPaperStructure(state, fresh(5, MAX_NEW_CLIENTS + 5))).not.toThrow();
    expect(() => assertPaperStructure(state, fresh(11, MAX_NEW_CLIENTS + 1))).toThrow(PaperStructureError);
  });

  it('is a PaperTooLargeError, so every size-limit caller answers it', () => {
    const err = new PaperStructureError();
    expect(err).toBeInstanceOf(PaperTooLargeError);
    expect(err.compactable).toBe(false);
    expect(err.message).toContain('structural limit');
  });
});
