// @vitest-environment jsdom
import { describe, expect, it } from 'vitest';
import * as Y from 'yjs';
import { Editor } from '@tiptap/core';
import Collaboration, { isChangeOrigin } from '@tiptap/extension-collaboration';
import { applyEditsToDoc, type ApplyEditsInput } from './edit';
import { PAPER_FRAGMENT, paperExtensions } from './extensions';
import { docFromUpdate, docToJSON, jsonToUpdate, plainText } from './ydoc';

const REMOTE_ORIGIN = Symbol('remote');
const input: ApplyEditsInput = { paperId: 'p1', orgId: 'o1', mode: 'direct', author: 'query', clientId: 'agent:run-1', runId: 'run-1' };

type SyncedListener = () => void;

function syncedProvider() {
  const listeners = new Set<SyncedListener>();
  let listening!: () => void;
  return {
    listening: new Promise<void>((resolve) => { listening = resolve; }),
    on(event: string, listener: SyncedListener) {
      if (event === 'synced') {
        listeners.add(listener);
        listening();
      }
    },
    off(event: string, listener: SyncedListener) {
      if (event === 'synced') listeners.delete(listener);
    },
    emitSynced() {
      for (const listener of [...listeners]) listener();
    },
  };
}

function tableRows(doc: Y.Doc): string[][] {
  const table = docToJSON(doc).content?.find((node) => node.type === 'table');
  return (table?.content ?? []).map((row) => (row.content ?? []).map((cell) => plainText(cell)));
}

async function openEditor(state: Uint8Array) {
  const doc = new Y.Doc();
  const updates: Uint8Array[] = [];
  doc.on('update', (update: Uint8Array, origin: unknown) => {
    if (origin !== REMOTE_ORIGIN) updates.push(update);
  });
  const provider = syncedProvider();
  const editor = new Editor({
    extensions: paperExtensions({
      // Match PaperEditor: remote blocks already have their server-side ids.
      uniqueIdFilter: (tr) => !isChangeOrigin(tr),
      extra: [Collaboration.configure({ document: doc, field: PAPER_FRAGMENT, provider })],
    }),
  });
  await provider.listening;
  Y.applyUpdate(doc, state, REMOTE_ORIGIN);
  provider.emitSynced();
  updates.length = 0;
  return { doc, editor, updates };
}

describe('paper Markdown tables in collaborative editors', () => {
  it('does not repair a table the server inserted into either open editor', async () => {
    const base = jsonToUpdate({ type: 'doc', content: [{ type: 'paragraph', attrs: { id: 'p1' }, content: [{ type: 'text', text: 'Seed' }] }] });
    const server = docFromUpdate(base);
    const tabs = await Promise.all([openEditor(base), openEditor(base)]);
    const expected = [['Metric', 'Q1', 'Q2'], ['Revenue', '10', '12'], ['Total', '', '']];
    try {
      const before = Y.encodeStateVector(server);
      expect(applyEditsToDoc(server, [{ op: 'insert', markdown: '| Metric | Q1 | Q2 |\n| --- | --- | --- |\n| Revenue | 10 | 12 |\n| Total |' }], input)).toMatchObject([{ ok: true }]);
      const update = Y.encodeStateAsUpdate(server, before);

      for (const tab of tabs) Y.applyUpdate(tab.doc, update, REMOTE_ORIGIN);
      // A selection update makes y-tiptap flush an appended table repair, if one exists.
      for (const tab of tabs) tab.editor.commands.setTextSelection(3);

      expect(tabs.map((tab) => tab.updates)).toEqual([[], []]);
      expect(tableRows(server)).toEqual(expected);
      expect(tabs.map((tab) => tableRows(tab.doc))).toEqual([expected, expected]);
    } finally {
      for (const tab of tabs) tab.editor.destroy();
    }
  });
});
