import { describe, expect, it, vi } from 'vitest';
import * as Y from 'yjs';
import { createStreamHub, type HubRow } from './stream-hub';
import { createProjections } from './stream-projection';

/** One document per paper for the readers who get deleted text dropped. */

const tick = () => new Promise((r) => setTimeout(r, 0));

function setup(maxBytes = 1024 * 1024, reserveBytes = 1) {
  const doc = new Y.Doc();
  doc.getText('t').insert(0, 'public');
  const rows: HubRow[] = [];
  const state = { update: Y.encodeStateAsUpdate(doc), seq: 0 };
  const readState = vi.fn(async () => state);
  const hub = createStreamHub(async (_p, _o, from) => rows.filter((r) => r.seq > from));
  const projections = createProjections({ hub, readState, maxBytes, reserveBytes });
  /** Stores a batch that inserted and deleted "secret", as a client's merged updates do. */
  const edit = (seq: number) => {
    const parts: Uint8Array[] = [];
    const off = (u: Uint8Array) => parts.push(u);
    doc.on('update', off);
    doc.getText('t').insert(6, ' secret');
    doc.getText('t').delete(6, 7);
    doc.getText('t').insert(6, ` edit${seq}`);
    doc.off('update', off);
    rows.push({ seq, update: Y.mergeUpdates(parts), clientId: 'agent:run-secret' });
    hub.notify('p', seq);
  };
  return { doc, rows, state, readState, hub, projections, edit };
}

function reader() {
  const lines: Uint8Array[] = [];
  return { lines, ends: 0, write: (l: Uint8Array) => lines.push(l), end() { this.ends++; } };
}

const decode = (line: Uint8Array) => JSON.parse(new TextDecoder().decode(line)) as { type: string; update: string; seq: number; clientId?: string; view?: string };
const bytesOf = (line: Uint8Array) => new Uint8Array(Buffer.from(decode(line).update, 'base64'));

describe('createProjections', () => {
  it('reads the state once for every reader of a paper and sends each the same lines', async () => {
    const t = setup();
    const a = reader();
    const b = reader();
    const ha = t.projections.open('p', 'org', 'member')!;
    const hb = t.projections.open('p', 'org', 'member')!;
    await ha.attach(a);
    await hb.attach(b);
    expect(t.readState).toHaveBeenCalledTimes(1);
    expect(t.projections.size).toBe(1);
    expect(b.lines[0]).toBe(a.lines[0]);
    t.edit(1);
    await tick();
    expect(a.lines).toHaveLength(2);
    expect(b.lines[1]).toBe(a.lines[1]);
    const event = decode(a.lines[1]);
    expect(event).toMatchObject({ type: 'update', seq: 1 });
    expect(event).not.toHaveProperty('clientId');
    // The raw row carries the deleted text; what readers get doesn't.
    expect(Buffer.from(t.rows[0].update).includes('secret')).toBe(true);
    expect(Buffer.from(bytesOf(a.lines[1])).includes('secret')).toBe(false);
    const replica = new Y.Doc();
    Y.applyUpdate(replica, bytesOf(a.lines[0]));
    Y.applyUpdate(replica, bytesOf(a.lines[1]));
    expect(replica.getText('t').toString()).toBe('public edit1');
  });

  it('sends a reader who comes later the document as it is now, at its seq', async () => {
    const t = setup();
    await t.projections.open('p', 'org', 'member')!.attach(reader());
    t.edit(1);
    await tick();
    const late = reader();
    await t.projections.open('p', 'org', 'member')!.attach(late);
    expect(t.readState).toHaveBeenCalledTimes(1);
    expect(decode(late.lines[0])).toMatchObject({ type: 'state', seq: 1 });
    expect(Buffer.from(bytesOf(late.lines[0])).includes('secret')).toBe(false);
    const replica = new Y.Doc();
    Y.applyUpdate(replica, bytesOf(late.lines[0]));
    expect(replica.getText('t').toString()).toBe('public edit1');
  });

  it('refuses a new paper past the byte budget, and still serves the paper it holds', async () => {
    const t = setup(1);
    await t.projections.open('p', 'org', 'member')!.attach(reader());
    expect(t.projections.bytes).toBeGreaterThanOrEqual(1);
    expect(t.projections.open('q', 'org', 'member')).toBeNull();
    expect(t.projections.open('p', 'org', 'member')).not.toBeNull();
  });

  it('counts a paper from its open, so opens of other papers while its state is read are refused', async () => {
    const t = setup(1000, 600);
    let answer = (_v: { update: Uint8Array; seq: number }) => {};
    t.readState.mockImplementationOnce(() => new Promise((r) => (answer = r)));
    const p = t.projections.open('p', 'org', 'member')!;
    const attached = p.attach(reader());
    // Both would hold a whole document once read: q waits for p's real size.
    expect(t.projections.open('q', 'org', 'member')).toBeNull();
    expect(t.projections.bytes).toBe(600);
    await tick();
    expect(t.readState).toHaveBeenCalledTimes(1);
    answer(t.state);
    await attached;
    expect(t.projections.bytes).toBe(t.state.update.length);
    expect(t.projections.open('q', 'org', 'member')).not.toBeNull();
  });

  it('keeps the public view and the org members\' copy apart', async () => {
    const t = setup();
    const member = reader();
    const pub = reader();
    await t.projections.open('p', 'org', 'member')!.attach(member);
    await t.projections.open('p', 'org', 'public')!.attach(pub);
    expect(t.projections.size).toBe(2);
    expect(t.readState).toHaveBeenCalledTimes(2);
    expect(pub.lines[0]).not.toBe(member.lines[0]);
    // Named on the state line: a tab must know it holds the public view (provider.ts).
    expect(decode(pub.lines[0]).view).toBe('public');
    expect(decode(member.lines[0]).view).toBe('member');
  });

  it('keeps no reader whose state line was refused, so later lines skip it', async () => {
    const t = setup();
    const kept = reader();
    await t.projections.open('p', 'org', 'member')!.attach(kept);
    const h = t.projections.open('p', 'org', 'member')!;
    let writes = 0;
    // The output budget refuses it: the route drops the stream, which releases the hold.
    await h.attach({ write: () => void (writes++, h.release()), end() {} });
    t.edit(1);
    await tick();
    expect(kept.lines).toHaveLength(2);
    expect(writes).toBe(1);
  });

  it('counts what the document holds, not every byte relayed since its state was read', async () => {
    const t = setup();
    await t.projections.open('p', 'org', 'member')!.attach(reader());
    const text = t.doc.getText('t');
    let seq = 0;
    const store = (change: () => void) => {
      const before = Y.encodeStateVector(t.doc);
      change();
      t.rows.push({ seq: ++seq, update: Y.encodeStateAsUpdate(t.doc, before), clientId: 'tab' });
      t.hub.notify('p', seq);
    };
    // Refreshed again and again: each row sends 200 kB that the next one deletes.
    for (let i = 0; i < 5; i++) {
      store(() => text.insert(0, 'x'.repeat(200_000)));
      await tick();
      store(() => text.delete(0, 200_000));
      await tick();
    }
    expect(t.projections.bytes).toBeLessThan(2 * 200_000 + 64 * 1024);
    // A new reader's state line is measured: the count is the document's size.
    const late = reader();
    await t.projections.open('p', 'org', 'member')!.attach(late);
    expect(t.projections.bytes).toBe(bytesOf(late.lines[0]).length);
  });

  it('reads again after a failed state read on reconnect, and ends its readers after the last retry', async () => {
    vi.useFakeTimers();
    try {
      const t = setup();
      const r = reader();
      const h = t.projections.open('p', 'org', 'member')!;
      await h.attach(r);
      t.edit(1);
      await vi.advanceTimersByTimeAsync(0);
      // Rows the reader missed while LISTEN was down: the recovery read fails once.
      t.doc.getText('t').insert(0, '>');
      t.state.update = Y.encodeStateAsUpdate(t.doc);
      t.state.seq = 2;
      t.readState.mockRejectedValueOnce(new Error('pool timeout'));
      h.resync();
      await vi.advanceTimersByTimeAsync(0);
      expect(r.lines).toHaveLength(2);
      await vi.advanceTimersByTimeAsync(500);
      expect(t.readState).toHaveBeenCalledTimes(3);
      expect(r.lines).toHaveLength(3);
      expect(decode(r.lines[2])).toMatchObject({ type: 'update', seq: 2 });
      expect(r.ends).toBe(0);

      t.readState.mockRejectedValue(new Error('database down'));
      h.resync();
      await vi.advanceTimersByTimeAsync(500 + 1000 + 2000 + 4000 + 8000);
      expect(t.readState).toHaveBeenCalledTimes(3 + 6);
      expect(r.ends).toBe(1);
    } finally {
      vi.useRealTimers();
    }
  });

  it('frees the document when its last reader leaves', async () => {
    const t = setup();
    const a = t.projections.open('p', 'org', 'member')!;
    const b = t.projections.open('p', 'org', 'member')!;
    await a.attach(reader());
    await b.attach(reader());
    a.release();
    a.release();
    expect(t.projections.size).toBe(1);
    b.release();
    expect(t.projections.size).toBe(0);
    expect(t.projections.bytes).toBe(0);
    expect(t.hub.size).toBe(0);
  });

  it('rejects an attach whose state read failed, and the next one reads again', async () => {
    const t = setup();
    t.readState.mockRejectedValueOnce(new Error('database down'));
    await expect(t.projections.open('p', 'org', 'member')!.attach(reader())).rejects.toThrow('database down');
    const r = reader();
    await t.projections.open('p', 'org', 'member')!.attach(r);
    expect(t.readState).toHaveBeenCalledTimes(2);
    expect(decode(r.lines[0]).type).toBe('state');
  });

  it('reads the state once more for a burst of reconnects, not once per reader', async () => {
    const t = setup();
    const handles = [t.projections.open('p', 'org', 'member')!, t.projections.open('p', 'org', 'member')!, t.projections.open('p', 'org', 'member')!];
    for (const h of handles) await h.attach(reader());
    for (const h of handles) h.resync();
    await tick();
    await tick();
    expect(t.readState).toHaveBeenCalledTimes(3);
  });

  it('ends its readers when the paper is gone', async () => {
    const t = setup();
    const r = reader();
    t.readState.mockResolvedValueOnce(null as never);
    await t.projections.open('p', 'org', 'member')!.attach(r);
    expect(r.ends).toBe(1);
    expect(r.lines).toHaveLength(0);
  });
});
