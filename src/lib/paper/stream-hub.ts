// Per process: the open streams of one paper share one read of its new rows
// per burst of notifies, instead of a transaction each per notify. A read
// starts at the smallest seq any of them has, and each stream gets the rows
// past its own. Notifies that land while a read is out are folded into one
// more read after it. A read that fails is retried with backoff; streams
// still behind after the last retry are dropped, so they reconnect for the
// whole state instead of staying stale without knowing.

/** Retries of a failed read, at 0.5, 1, 2, 4 and 8 s. */
const CATCHUP_RETRIES = 5;
const CATCHUP_RETRY_MS = 500;

export interface HubRow {
  seq: number;
  update: Uint8Array;
  clientId: string;
}

/** Rows after `seq`, or null when some were compacted away. */
export type FetchSince = (paperId: string, orgId: string, seq: number) => Promise<HubRow[] | null>;

export interface HubStream {
  /** Rows after the stream's seq, in order. */
  deliver(rows: HubRow[]): void;
  /** Sends the whole state; resolves to its seq, or null once the stream is gone. */
  resend(): Promise<number | null>;
  /** Rows past its seq couldn't be read, after every retry: close it, so it reconnects. */
  fail(): void;
}

export interface HubMember {
  /** The first state is sent: the stream gets rows from here on. */
  ready: Promise<void>;
  /** Sends the whole state again (missed notifies), with the stream left out of reads meanwhile. */
  resync(): Promise<void>;
  leave(): void;
}

export interface StreamHub {
  /** Joins with the whole state sent first. */
  join(paperId: string, orgId: string, stream: HubStream): HubMember;
  /** A notify: rows up to `seq` are committed. */
  notify(paperId: string, seq: number): void;
  /** Papers with an open stream here. */
  readonly size: number;
}

interface Member {
  stream: HubStream;
  seq: number;
  /** State reads queued or running: rows wait until they're done. */
  resyncs: number;
  chain: Promise<void>;
}

interface Entry {
  orgId: string;
  members: Set<Member>;
  latest: number;
  reading: boolean;
  /** Reads failed in a row. */
  failures: number;
  retry: ReturnType<typeof setTimeout> | null;
}

export function createStreamHub(fetchSince: FetchSince): StreamHub {
  const papers = new Map<string, Entry>();

  const pump = async (paperId: string, entry: Entry): Promise<void> => {
    if (entry.reading) return;
    entry.reading = true;
    let failed = false;
    try {
      for (;;) {
        const behind = [...entry.members].filter((m) => m.resyncs === 0 && m.seq < entry.latest);
        if (behind.length === 0) break;
        const from = Math.min(...behind.map((m) => m.seq));
        const rows = await fetchSince(paperId, entry.orgId, from);
        if (rows === null) {
          // Only the ones at `from` are known to be behind the compaction; the rest are read next.
          // A failed state read is not retried by a notify (it may never come): the stream is closed, so it reconnects.
          for (const m of behind) {
            if (m.seq !== from || !entry.members.has(m)) continue;
            void resync(paperId, entry, m).catch((err) => {
              console.error(`[paper-stream] state read failed for ${paperId}:`, err);
              if (entry.members.has(m)) m.stream.fail();
            });
          }
          continue;
        }
        if (rows.length === 0) break;
        for (const m of entry.members) {
          // One that came back from a state read older than `from` would miss rows: it waits for the next read.
          if (m.resyncs > 0 || m.seq < from) continue;
          const fresh = rows.filter((r) => r.seq > m.seq);
          if (fresh.length === 0) continue;
          m.seq = fresh.at(-1)!.seq;
          m.stream.deliver(fresh);
        }
        entry.latest = Math.max(entry.latest, rows.at(-1)!.seq);
      }
    } catch (err) {
      console.error(`[paper-stream] catch-up failed for ${paperId}:`, err);
      failed = true;
    } finally {
      entry.reading = false;
    }
    if (failed) {
      scheduleRetry(paperId, entry);
    } else {
      entry.failures = 0;
      if (entry.retry) clearTimeout(entry.retry);
      entry.retry = null;
    }
  };

  // A notify for the same seq is ignored (entry.latest already has it), so
  // without this the rows of a failed read would wait for the next edit.
  const scheduleRetry = (paperId: string, entry: Entry): void => {
    if (entry.retry || papers.get(paperId) !== entry) return;
    if (entry.failures >= CATCHUP_RETRIES) {
      entry.failures = 0;
      for (const m of entry.members) if (m.resyncs === 0 && m.seq < entry.latest) m.stream.fail();
      return;
    }
    const delay = CATCHUP_RETRY_MS * 2 ** entry.failures;
    entry.failures++;
    entry.retry = setTimeout(() => {
      entry.retry = null;
      void pump(paperId, entry);
    }, delay);
    entry.retry.unref?.();
  };

  const resync = (paperId: string, entry: Entry, m: Member): Promise<void> => {
    m.resyncs++;
    const run = m.chain.then(async () => {
      try {
        const seq = await m.stream.resend();
        if (seq !== null) m.seq = Math.max(m.seq, seq);
      } finally {
        m.resyncs--;
      }
      if (m.resyncs === 0 && m.seq < entry.latest && entry.members.has(m)) void pump(paperId, entry);
    });
    m.chain = run.catch(() => {});
    return run;
  };

  return {
    join(paperId, orgId, stream) {
      let entry = papers.get(paperId);
      if (!entry) {
        entry = { orgId, members: new Set(), latest: 0, reading: false, failures: 0, retry: null };
        papers.set(paperId, entry);
      }
      const joined = entry;
      const m: Member = { stream, seq: 0, resyncs: 0, chain: Promise.resolve() };
      joined.members.add(m);
      return {
        ready: resync(paperId, joined, m),
        resync: () => resync(paperId, joined, m),
        leave() {
          joined.members.delete(m);
          if (joined.members.size === 0 && papers.get(paperId) === joined) {
            papers.delete(paperId);
            if (joined.retry) clearTimeout(joined.retry);
            joined.retry = null;
          }
        },
      };
    },
    notify(paperId, seq) {
      const entry = papers.get(paperId);
      if (!entry || seq <= entry.latest) return;
      entry.latest = seq;
      void pump(paperId, entry);
    },
    get size() {
      return papers.size;
    },
  };
}

/** Up to `max` streams per key; `take` returns the slot's release (safe to call twice), or null when they're all taken. */
export function streamSlots(max: number) {
  const used = new Map<string, number>();
  return {
    take(key: string): (() => void) | null {
      const n = used.get(key) ?? 0;
      if (n >= max) return null;
      used.set(key, n + 1);
      let released = false;
      return () => {
        if (released) return;
        released = true;
        const left = (used.get(key) ?? 1) - 1;
        if (left > 0) used.set(key, left);
        else used.delete(key);
      };
    },
    get size(): number {
      return used.size;
    },
  };
}
