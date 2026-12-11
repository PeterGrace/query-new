import { describe, expect, it, vi } from 'vitest';
import * as Y from 'yjs';
import { SQL } from 'drizzle-orm';
import { PgDialect } from 'drizzle-orm/pg-core';
import * as ydoc from './ydoc';
import { MAX_NEW_CLIENTS, PaperStructureError } from './structure';

const transaction = vi.fn();
const update = vi.fn();
const select = vi.fn();
vi.mock('@/lib/db', () => ({ db: { transaction: (...args: unknown[]) => transaction(...args), update: (...args: unknown[]) => update(...args), select: (...args: unknown[]) => select(...args) } }));
vi.mock('@/lib/db/pg-notify', () => ({ PAPER_EVENTS_CHANNEL: 'paper_events' }));

const { appendFits, appendUpdate, autoVersionDue, COMPACT_AFTER_BYTES, compactionDue, MAX_PAPER_BYTES, readPaperJSON, readPaperState, saveVersionIfChanged, withPaperLocked } = await import('./sync');

/** A drizzle query that resolves to `result` whatever is chained on it. */
function query(result: unknown): unknown {
  const q: unknown = new Proxy(() => {}, {
    get: (_t, prop) => (prop === 'then' ? (res: (v: unknown) => void, rej: (e: unknown) => void) => Promise.resolve(result).then(res, rej) : () => q),
  });
  return q;
}

const chart = (rows: number[][]) => ({
  type: 'doc',
  content: [
    { type: 'paragraph', content: [{ type: 'text', text: 'Revenue' }] },
    { type: 'dataBlock', attrs: { kind: 'chart', title: 'Revenue', payload: { title: 'Revenue', rows } } },
  ],
});

describe('materialised paper cache', () => {
  it('reuses unchanged state and JSON, but not a new seq, compaction, or another org', async () => {
    const snapshot = Buffer.from(ydoc.jsonToUpdate(chart([[1]])));
    let stateSeq = 0;
    let rows: Array<{ seq: number; update: Buffer }> = [];
    transaction.mockImplementation(async (fn: (t: unknown) => unknown) => {
      const results = [[{ ydocState: snapshot, stateSeq }], rows];
      return fn({ select: () => query(results.shift()) });
    });
    const decode = vi.spyOn(ydoc, 'docToJSON');
    try {
      const first = await readPaperJSON('cache', 'org');
      const expected = structuredClone(first);
      first!.content = [];
      expect(await readPaperJSON('cache', 'org')).toEqual(expected);
      expect(decode).toHaveBeenCalledTimes(1);
      rows = [{ seq: 1, update: snapshot }];
      await readPaperJSON('cache', 'org');
      await readPaperJSON('cache', 'org');
      expect(decode).toHaveBeenCalledTimes(2);
      stateSeq = 1;
      rows = [];
      expect((await readPaperState('cache', 'org'))!.stateSeq).toBe(1);
      await readPaperJSON('cache', 'org');
      expect(decode).toHaveBeenCalledTimes(3);
      await readPaperJSON('cache', 'other-org');
      expect(decode).toHaveBeenCalledTimes(4);
    } finally { decode.mockRestore(); }
  });

  it('evicts old entries rather than retaining every paper read', async () => {
    const snapshot = Buffer.from(ydoc.jsonToUpdate(chart([[1]])));
    transaction.mockImplementation(async (fn: (t: unknown) => unknown) => {
      const results = [[{ ydocState: snapshot, stateSeq: 0 }], []];
      return fn({ select: () => query(results.shift()) });
    });
    await readPaperJSON('evict-0', 'org');
    for (let i = 1; i <= 16; i++) await readPaperJSON(`evict-${i}`, 'org');
    const decode = vi.spyOn(ydoc, 'docToJSON');
    try {
      await readPaperJSON('evict-0', 'org');
      expect(decode).toHaveBeenCalledTimes(1);
    } finally { decode.mockRestore(); }
  });

  it('keeps a recently hit entry over older ones', async () => {
    const snapshot = Buffer.from(ydoc.jsonToUpdate(chart([[1]])));
    transaction.mockImplementation(async (fn: (t: unknown) => unknown) => {
      const results = [[{ ydocState: snapshot, stateSeq: 0 }], []];
      return fn({ select: () => query(results.shift()) });
    });
    await readPaperJSON('lru-0', 'org');
    for (let i = 1; i <= 15; i++) await readPaperJSON(`lru-${i}`, 'org');
    await readPaperJSON('lru-0', 'org');
    for (let i = 16; i <= 17; i++) await readPaperJSON(`lru-${i}`, 'org');
    const decode = vi.spyOn(ydoc, 'docToJSON');
    try {
      await readPaperJSON('lru-0', 'org');
      expect(decode).not.toHaveBeenCalled();
    } finally { decode.mockRestore(); }
  });

  it('invalidates after an append even before another read observes its seq', async () => {
    const snapshot = Buffer.from(ydoc.jsonToUpdate(chart([[1]])));
    transaction.mockImplementation(async (fn: (t: unknown) => unknown) => {
      const results = [[{ ydocState: snapshot, stateSeq: 0 }], []];
      return fn({ select: () => query(results.shift()) });
    });
    await readPaperJSON('invalidate', 'org');
    transaction.mockResolvedValueOnce(8);
    update.mockReturnValue({ set: () => ({ where: () => Promise.resolve() }) });
    const logged = vi.spyOn(console, 'error').mockImplementation(() => {});
    try {
      await appendUpdate({ paperId: 'invalidate', orgId: 'org', update: snapshot, clientId: 'tab' });
    } finally { logged.mockRestore(); }
    const decode = vi.spyOn(ydoc, 'docToJSON');
    try {
      await readPaperJSON('invalidate', 'org');
      expect(decode).toHaveBeenCalledTimes(1);
    } finally { decode.mockRestore(); }
  });
});

describe('compaction trigger', () => {
  it('folds byte-heavy rows during housekeeping even with only three rows', async () => {
    const snapshot = Buffer.from(ydoc.jsonToUpdate({ type: 'doc', content: [{ type: 'paragraph' }] }));
    const results = [[{ ydocState: snapshot, stateSeq: 0 }], [{ seq: 11, update: snapshot }]];
    const tx = { select: () => query(results.shift()), update: vi.fn(() => query(undefined)), delete: vi.fn(() => query(undefined)) };
    select.mockReturnValueOnce({ from: () => ({ innerJoin: vi.fn(() => ({ where: (condition: SQL) => {
      const compiled = new PgDialect().sqlToQuery(condition);
      expect(compiled.sql).toContain('paper_updates');
      expect(compiled.sql).toContain('state_seq');
      expect(compiled.sql).toContain(' > ');
      return query([{ n: 3, bytes: COMPACT_AFTER_BYTES }]);
    } })) }) }).mockReturnValueOnce(query([{ createdAt: new Date() }]));
    transaction.mockResolvedValueOnce(11).mockImplementation(async (fn: (t: unknown) => unknown) => fn(tx));
    update.mockReturnValue({ set: () => ({ where: () => Promise.resolve() }) });
    await appendUpdate({ paperId: 'byte-compaction', orgId: 'org', update: snapshot, clientId: 'tab' });
    await vi.waitFor(() => expect(tx.delete).toHaveBeenCalledTimes(1));
  });

  it('compacts at either threshold, including bytes far below 300 rows', () => {
    expect(compactionDue(299, COMPACT_AFTER_BYTES - 1)).toBe(false);
    expect(compactionDue(300, 1)).toBe(true);
    expect(compactionDue(3, COMPACT_AFTER_BYTES)).toBe(true);
  });
});

describe('structural append admission', () => {
  it('refuses before insert under the append lock when one update adds more new clients than the cap', async () => {
    const clients = (from: number, n: number) => Y.mergeUpdates(Array.from({ length: n }, (_, i) => {
      const doc = new Y.Doc();
      doc.clientID = from + i;
      doc.getMap('m').set(String(from + i), i);
      const bytes = Y.encodeStateAsUpdate(doc);
      doc.destroy();
      return bytes;
    }));
    const snapshot = Buffer.from(clients(1, MAX_NEW_CLIENTS));
    const results = [[{ snapshot: snapshot.length, rows: 0 }], [{ ydocState: snapshot, stateSeq: 0 }], []];
    const tx = { execute: vi.fn(async () => {}), select: () => query(results.shift()), insert: vi.fn(() => query([{ seq: 12 }])) };
    transaction.mockImplementation(async (fn: (t: unknown) => unknown) => fn(tx));
    await expect(appendUpdate({ paperId: 'structural', orgId: 'org', clientId: 'tab', update: clients(MAX_NEW_CLIENTS + 1, MAX_NEW_CLIENTS + 1) })).rejects.toBeInstanceOf(PaperStructureError);
    expect(tx.execute).toHaveBeenCalledTimes(1);
    expect(tx.insert).not.toHaveBeenCalled();
  });
});

describe('appendFits', () => {
  it('judges a restore by the document it leaves, not what is stored plus its diff', () => {
    // Near the cap, a restore's diff carries the version's whole content but deletes what it replaces.
    const stored = { snapshot: MAX_PAPER_BYTES - 1024 * 1024, rows: 0, update: 2 * 1024 * 1024 };
    expect(appendFits(stored)).toBe(false);
    expect(appendFits({ result: MAX_PAPER_BYTES - 3 * 1024 * 1024 })).toBe(true);
    expect(appendFits({ result: MAX_PAPER_BYTES + 1 })).toBe(false);
  });

  it('counts the snapshot, the uncompacted rows and the update otherwise', () => {
    expect(appendFits({ snapshot: MAX_PAPER_BYTES - 10, rows: 5, update: 5 })).toBe(true);
    expect(appendFits({ snapshot: MAX_PAPER_BYTES - 10, rows: 5, update: 6 })).toBe(false);
  });
});

describe('autoVersionDue', () => {
  const old = new Date(Date.now() - 11 * 60 * 1000);

  it('saves one when only a chart, an image or formatting changed, not the text', () => {
    expect(autoVersionDue({ createdAt: old, content: chart([[1, 2]]) }, chart([[1, 3]]))).toBe(true);
    const image = (src: string) => ({ type: 'doc', content: [{ type: 'image', attrs: { src, alt: 'x' } }] });
    expect(autoVersionDue({ createdAt: old, content: image('/a') }, image('/b'))).toBe(true);
    const text = (marks?: Array<{ type: string }>) => ({ type: 'doc', content: [{ type: 'paragraph', content: [{ type: 'text', text: 'Same', marks }] }] });
    expect(autoVersionDue({ createdAt: old, content: text() }, text([{ type: 'bold' }]))).toBe(true);
  });

  it('skips one when nothing changed, whatever order jsonb kept the keys in, or the last is recent', () => {
    const stored = { content: [{ attrs: { payload: { rows: [[1, 2]], title: 'Revenue' }, title: 'Revenue', kind: 'chart' }, type: 'dataBlock' }], type: 'doc' };
    expect(autoVersionDue({ createdAt: old, content: stored }, { type: 'doc', content: [chart([[1, 2]]).content[1]] })).toBe(false);
    expect(autoVersionDue({ createdAt: new Date(), content: chart([[1, 2]]) }, chart([[9, 9]]))).toBe(false);
    expect(autoVersionDue(undefined, chart([]))).toBe(true);
  });
});

describe('saveVersionIfChanged', () => {
  function tx(latest: unknown[]) {
    const selects = [latest, [{ n: 3 }]];
    const inserted: Array<Record<string, unknown>> = [];
    const t = {
      execute: vi.fn(async () => {}),
      select: vi.fn(() => query(selects.shift())),
      insert: vi.fn(() => ({ values: (v: Record<string, unknown>) => (inserted.push(v), query([{ id: 'new-version' }])) })),
      update: vi.fn(() => query(undefined)),
    };
    transaction.mockImplementation(async (fn: (t: unknown) => Promise<unknown>) => fn(t));
    return { t, inserted };
  }

  it('saves nothing when the latest version has the same content', async () => {
    const { inserted } = tx([{ id: 'latest', content: { content: chart([[1]]).content, type: 'doc' } }]);
    await expect(saveVersionIfChanged({ paperId: 'p', orgId: 'org', authorKind: 'user', content: chart([[1]]) })).resolves.toEqual({ id: 'latest', created: false });
    expect(inserted).toHaveLength(0);
  });

  it('saves the next version when the content changed', async () => {
    const { inserted } = tx([{ id: 'latest', content: chart([[1]]) }]);
    await expect(saveVersionIfChanged({ paperId: 'p', orgId: 'org', authorKind: 'user', label: 'Q3', content: chart([[2]]) })).resolves.toEqual({ id: 'new-version', created: true });
    expect(inserted).toEqual([expect.objectContaining({ versionNumber: 4, label: 'Q3' })]);
  });
});

describe('per-paper append queue', () => {
  it('takes one pool connection per paper at a time in this process', async () => {
    const pending: Array<() => void> = [];
    transaction.mockReset();
    transaction.mockImplementation(() => new Promise<void>((resolve) => pending.push(resolve)));
    const first = withPaperLocked('p1', 'org', async () => {});
    const second = withPaperLocked('p1', 'org', async () => {});
    const other = withPaperLocked('p2', 'org', async () => {});
    await new Promise((r) => setTimeout(r, 0));
    // p1's second waits in memory, not on a connection; p2 goes alongside.
    expect(transaction).toHaveBeenCalledTimes(2);
    pending.shift()!();
    await first;
    await new Promise((r) => setTimeout(r, 0));
    expect(transaction).toHaveBeenCalledTimes(3);
    pending.forEach((resolve) => resolve());
    await Promise.all([second, other]);
  });
});

describe('after an append committed', () => {
  // The update is stored: a 500 would have the client send it again, or a restore's caller restore again.
  it('answers with the seq though the updatedAt write fails (a restore runs the same afterInsert)', async () => {
    transaction.mockReset();
    transaction.mockResolvedValue(7);
    update.mockReturnValue({ set: () => ({ where: () => Promise.reject(new Error('pool timeout')) }) });
    const logged = vi.spyOn(console, 'error').mockImplementation(() => {});
    try {
      await expect(appendUpdate({ paperId: 'p1', orgId: 'org', update: new Uint8Array([0]), clientId: 'tab-1' })).resolves.toBe(7);
    } finally {
      logged.mockRestore();
    }
  });
});
