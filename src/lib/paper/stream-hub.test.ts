import { afterEach, describe, expect, it, vi } from 'vitest';
import { createStreamHub, streamSlots, type HubRow } from './stream-hub';

function deferred<T>() {
  let resolve!: (value: T) => void;
  const promise = new Promise<T>((res) => (resolve = res));
  return { promise, resolve };
}

function row(seq: number): HubRow {
  return { seq, update: new Uint8Array([seq]), clientId: `c${seq}` };
}

/** A stream whose state is at `seq`, recording what it's sent. */
function stream(seq: number) {
  const got: number[][] = [];
  return {
    got,
    resends: 0,
    fails: 0,
    fail() {
      this.fails++;
    },
    deliver(rows: HubRow[]) {
      got.push(rows.map((r) => r.seq));
    },
    async resend(): Promise<number | null> {
      this.resends++;
      return seq;
    },
  };
}

const tick = () => new Promise((r) => setTimeout(r, 0));

afterEach(() => {
  vi.useRealTimers();
});

describe('createStreamHub', () => {
  it('reads once per burst of notifies, for every stream of the paper', async () => {
    const reads: Array<{ from: number; reply: ReturnType<typeof deferred<HubRow[] | null>> }> = [];
    const hub = createStreamHub((_paperId, _orgId, from) => {
      const reply = deferred<HubRow[] | null>();
      reads.push({ from, reply });
      return reply.promise;
    });
    const streams = [stream(0), stream(0), stream(0)];
    const members = streams.map((s) => hub.join('p', 'org', s));
    await Promise.all(members.map((m) => m.ready));

    hub.notify('p', 1);
    hub.notify('p', 1);
    expect(reads).toHaveLength(1);
    // Arriving while the first read is out: folded into one more.
    hub.notify('p', 2);
    hub.notify('p', 3);
    reads[0].reply.resolve([row(1)]);
    await tick();
    expect(reads.map((r) => r.from)).toEqual([0, 1]);
    reads[1].reply.resolve([row(2), row(3)]);
    await tick();
    expect(reads).toHaveLength(2);
    for (const s of streams) expect(s.got).toEqual([[1], [2, 3]]);
    members.forEach((m) => m.leave());
    expect(hub.size).toBe(0);
  });

  it('reads from the stream furthest behind and gives each the rows past its own', async () => {
    const fetch = vi.fn(async (_p: string, _o: string, from: number) => [4, 5, 6].filter((s) => s > from).map(row));
    const hub = createStreamHub(fetch);
    const ahead = stream(5);
    const behind = stream(3);
    await hub.join('p', 'org', ahead).ready;
    await hub.join('p', 'org', behind).ready;
    hub.notify('p', 6);
    await tick();
    expect(fetch).toHaveBeenCalledTimes(1);
    expect(fetch.mock.calls[0][2]).toBe(3);
    expect(ahead.got).toEqual([[6]]);
    expect(behind.got).toEqual([[4, 5, 6]]);
  });

  it('sends its state again to a stream behind a compaction, and keeps the others going', async () => {
    const fetch = vi.fn(async (_p: string, _o: string, from: number) => (from < 4 ? null : [row(5)]));
    const hub = createStreamHub(fetch);
    const old = stream(2);
    const fresh = stream(4);
    await hub.join('p', 'org', old).ready;
    await hub.join('p', 'org', fresh).ready;
    old.resend = async function () {
      this.resends++;
      return 5;
    };
    hub.notify('p', 5);
    await tick();
    expect(old.resends).toBe(2);
    expect(old.got).toEqual([]);
    expect(fresh.got).toEqual([[5]]);
    expect(fetch.mock.calls.map((c) => c[2])).toEqual([2, 4]);
  });

  it('closes a stream behind a compaction whose state read fails, so it reconnects', async () => {
    const fetch = vi.fn(async (_p: string, _o: string, from: number) => (from < 4 ? null : [row(5)]));
    const hub = createStreamHub(fetch);
    const old = stream(2);
    const fresh = stream(4);
    await hub.join('p', 'org', old).ready;
    await hub.join('p', 'org', fresh).ready;
    old.resend = async function () {
      this.resends++;
      throw new Error('pool timeout');
    };
    const quiet = vi.spyOn(console, 'error').mockImplementation(() => {});
    hub.notify('p', 5);
    await tick();
    quiet.mockRestore();
    expect(old.fails).toBe(1);
    expect(fresh.fails).toBe(0);
    expect(fresh.got).toEqual([[5]]);
  });

  it('holds rows back from a stream until its state is sent, then catches it up', async () => {
    const fetch = vi.fn(async (_p: string, _o: string, from: number) => [1, 2].filter((s) => s > from).map(row));
    const hub = createStreamHub(fetch);
    const state = deferred<number | null>();
    const s = stream(0);
    s.resend = () => state.promise;
    const member = hub.join('p', 'org', s);
    hub.notify('p', 2);
    await tick();
    expect(fetch).not.toHaveBeenCalled();
    state.resolve(1);
    await member.ready;
    await tick();
    expect(fetch.mock.calls.map((c) => c[2])).toEqual([1]);
    expect(s.got).toEqual([[2]]);
  });

  it('retries a failed read, though the notify for its rows came only once', async () => {
    vi.useFakeTimers({ toFake: ['setTimeout', 'clearTimeout'] });
    const fetch = vi.fn(async (_p: string, _o: string, from: number) => [1].filter((s) => s > from).map(row));
    fetch.mockRejectedValueOnce(new Error('connection reset'));
    const hub = createStreamHub(fetch);
    const s = stream(0);
    await hub.join('p', 'org', s).ready;
    hub.notify('p', 1);
    await vi.advanceTimersByTimeAsync(0);
    // The same seq again (a second replica's notify, a reconnect): already counted.
    hub.notify('p', 1);
    await vi.advanceTimersByTimeAsync(0);
    expect(fetch).toHaveBeenCalledTimes(1);
    expect(s.got).toEqual([]);
    await vi.advanceTimersByTimeAsync(500);
    expect(fetch).toHaveBeenCalledTimes(2);
    expect(s.got).toEqual([[1]]);
    expect(s.fails).toBe(0);
  });

  it('drops the streams still behind after the last retry, so they reconnect', async () => {
    vi.useFakeTimers({ toFake: ['setTimeout', 'clearTimeout'] });
    const fetch = vi.fn(async (): Promise<HubRow[] | null> => {
      throw new Error('database down');
    });
    const hub = createStreamHub(fetch);
    const behind = stream(0);
    const ahead = stream(3);
    await hub.join('p', 'org', behind).ready;
    await hub.join('p', 'org', ahead).ready;
    hub.notify('p', 2);
    await vi.advanceTimersByTimeAsync(500 + 1000 + 2000 + 4000 - 1);
    expect(behind.fails).toBe(0);
    await vi.advanceTimersByTimeAsync(1 + 8000);
    expect(fetch).toHaveBeenCalledTimes(6);
    expect(behind.fails).toBe(1);
    expect(ahead.fails).toBe(0);
    await vi.advanceTimersByTimeAsync(60_000);
    expect(fetch).toHaveBeenCalledTimes(6);
  });
});

describe('streamSlots', () => {
  it('caps streams per key and frees a slot once, on release', () => {
    const slots = streamSlots(2);
    const a = slots.take('p')!;
    const b = slots.take('p')!;
    expect(slots.take('p')).toBeNull();
    expect(slots.take('q')).not.toBeNull();
    a();
    a();
    expect(slots.take('p')).not.toBeNull();
    expect(slots.take('p')).toBeNull();
    b();
  });
});
