import { updateSanitizer, type UpdateSanitizer } from './ydoc';
import type { HubMember, HubRow, HubStream, StreamHub } from './stream-hub';

// Per process: one copy of a paper's document for every stream that must not
// receive deleted text (signed-out, other-org and read-only readers), instead
// of one per stream. It reads the paper through the hub like a stream, applies
// each row once, and sends every reader the same encoded line, so a hundred
// readers of a 25 MB paper hold one document and one copy of each line.
// Signed-out and other-org readers share a second copy, the public view
// (public-view.ts): without the blocks' SQL and ids or suggestion authors.

/** Retries of a failed state read after a reconnect, at 0.5, 1, 2, 4 and 8 s; then the readers are ended, so they reconnect. */
const RESYNC_RETRIES = 5;
const RESYNC_RETRY_MS = 500;
/** Relayed past twice the last measure plus this, a document's size is measured again. */
const MEASURE_SLACK_BYTES = 64 * 1024;

/** `public`: a signed-out or other-org reader. `member`: a reader of the paper's org who can't edit. */
export type ProjectionView = 'member' | 'public';

export interface ProjectionReader {
  /** One line of the stream, shared by every reader of the paper: enqueue it as is. */
  write(line: Uint8Array): void;
  /** The paper is gone or its rows can't be read: close the stream, so it reconnects. */
  end(): void;
}

export interface ProjectionHandle {
  /** Sends the reader the state, then every update; rejects when the state can't be read. */
  attach(reader: ProjectionReader): Promise<void>;
  /** Missed notifies: the state is read again and what's new is sent to every reader. */
  resync(): void;
  /** Safe to call twice. */
  release(): void;
}

export type ReadState = (paperId: string, orgId: string) => Promise<{ update: Uint8Array; seq: number } | null>;

export interface Projections {
  /** A hold on the paper's projection for that view, or null when a new one would pass the byte budget. */
  open(paperId: string, orgId: string, view: ProjectionView): ProjectionHandle | null;
  /** Encoded bytes of the documents held (their state when last encoded, plus what was applied since), and reserved for those being read. */
  readonly bytes: number;
  readonly size: number;
}

interface Projection {
  key: string;
  paperId: string;
  orgId: string;
  view: ProjectionView;
  holds: number;
  readers: Set<ProjectionReader>;
  sanitizer: UpdateSanitizer | null;
  seq: number;
  bytes: number;
  /** `bytes` when the state was last encoded. */
  measured: number;
  /** The state line, until the document changes. */
  stateLine: Uint8Array | null;
  member: HubMember | null;
  ready: Promise<void> | null;
  resyncing: boolean;
  resyncAgain: boolean;
  /** State reads after a reconnect that failed in a row. */
  resyncFailures: number;
  resyncRetry: ReturnType<typeof setTimeout> | null;
}

const encoder = new TextEncoder();
const line = (event: Record<string, unknown>) => encoder.encode(`${JSON.stringify(event)}\n`);
const b64 = (bytes: Uint8Array) => Buffer.from(bytes).toString('base64');

/**
 * `reserveBytes`: counted for a projection from its open until its state is
 * read (then its real size): the most a paper's state can be, so opens of many
 * papers at once can't all pass the budget before any of them is counted.
 */
export function createProjections(opts: { hub: StreamHub; readState: ReadState; maxBytes: number; reserveBytes: number }): Projections {
  const projections = new Map<string, Projection>();
  let total = 0;

  const setBytes = (p: Projection, bytes: number) => {
    total += bytes - p.bytes;
    p.bytes = bytes;
  };

  /** The document's state, with its size counted in place of the estimate. */
  const measure = (p: Projection, sanitizer: UpdateSanitizer): Uint8Array => {
    const state = sanitizer.state();
    setBytes(p, state.length);
    p.measured = state.length;
    return state;
  };

  const broadcast = (p: Projection, update: Uint8Array, seq: number) => {
    p.stateLine = null;
    setBytes(p, p.bytes + update.length);
    // What was relayed may have been deleted since (a Refresh re-sends a whole
    // payload): measured again once the estimate doubles, so the count follows
    // the document, at a cost spread over what was relayed.
    if (p.sanitizer && p.bytes > 2 * p.measured + MEASURE_SLACK_BYTES) measure(p, p.sanitizer);
    const encoded = line({ type: 'update', update: b64(update), seq });
    for (const reader of p.readers) reader.write(encoded);
  };

  const endAll = (p: Projection) => {
    const readers = [...p.readers];
    p.readers.clear();
    for (const reader of readers) reader.end();
  };

  const streamFor = (p: Projection): HubStream => ({
    deliver(rows: HubRow[]) {
      for (const row of rows) {
        p.seq = row.seq;
        // No clientId: it names the writer (agent:<runId>), and only the writer's own tab needs it.
        const update = p.sanitizer?.sanitize(row.update) ?? null;
        if (update) broadcast(p, update, row.seq);
      }
    },
    async resend() {
      const state = await opts.readState(p.paperId, p.orgId);
      if (projections.get(p.key) !== p) return null;
      if (!state) {
        endAll(p);
        return null;
      }
      if (!p.sanitizer) {
        p.sanitizer = updateSanitizer(state.update, { publicView: p.view === 'public' });
        setBytes(p, state.update.length);
        p.measured = state.update.length;
      } else {
        // Behind a compaction or missed notifies: Yjs applies only what this copy lacks.
        const update = p.sanitizer.sanitize(state.update);
        if (update) broadcast(p, update, state.seq);
      }
      p.seq = Math.max(p.seq, state.seq);
      return state.seq;
    },
    fail() {
      endAll(p);
    },
  });

  const join = (p: Projection): Promise<void> => {
    const member = opts.hub.join(p.paperId, p.orgId, streamFor(p));
    p.member = member;
    const ready = member.ready.catch((err: unknown) => {
      // The next reader to attach tries again.
      if (p.member === member) {
        member.leave();
        p.member = null;
        p.ready = null;
      }
      throw err;
    });
    p.ready = ready;
    return ready;
  };

  const teardown = (p: Projection) => {
    if (projections.get(p.key) === p) projections.delete(p.key);
    if (p.resyncRetry) clearTimeout(p.resyncRetry);
    p.resyncRetry = null;
    p.member?.leave();
    p.member = null;
    p.sanitizer?.destroy();
    p.sanitizer = null;
    p.stateLine = null;
    setBytes(p, 0);
  };

  const resync = (p: Projection) => {
    if (!p.member) return;
    // A reconnect calls every stream of the paper back: one read for all of them, and one more for those that came during it.
    if (p.resyncing) {
      p.resyncAgain = true;
      return;
    }
    p.resyncing = true;
    void p.member
      .resync()
      .then(
        () => {
          p.resyncFailures = 0;
        },
        (err) => {
          console.error(`[paper-stream] state read failed for ${p.paperId}:`, err);
          retryResync(p);
        },
      )
      .finally(() => {
        p.resyncing = false;
        if (p.resyncAgain) {
          p.resyncAgain = false;
          resync(p);
        }
      });
  };

  // No later notify may come to bring the readers up to date: read again, and
  // past the last retry end them, so they reconnect rather than stay stale.
  const retryResync = (p: Projection) => {
    if (p.resyncRetry || projections.get(p.key) !== p) return;
    if (p.resyncFailures >= RESYNC_RETRIES) {
      p.resyncFailures = 0;
      endAll(p);
      return;
    }
    const delay = RESYNC_RETRY_MS * 2 ** p.resyncFailures;
    p.resyncFailures++;
    p.resyncRetry = setTimeout(() => {
      p.resyncRetry = null;
      resync(p);
    }, delay);
    p.resyncRetry.unref?.();
  };

  return {
    open(paperId, orgId, view) {
      const key = `${view}:${paperId}`;
      let p = projections.get(key);
      if (!p) {
        // Past the budget, only papers already held are served.
        if (total + opts.reserveBytes > opts.maxBytes) return null;
        p = { key, paperId, orgId, view, holds: 0, readers: new Set(), sanitizer: null, seq: 0, bytes: 0, measured: 0, stateLine: null, member: null, ready: null, resyncing: false, resyncAgain: false, resyncFailures: 0, resyncRetry: null };
        projections.set(key, p);
        setBytes(p, opts.reserveBytes);
      }
      const held = p;
      held.holds++;
      let reader: ProjectionReader | null = null;
      let released = false;
      return {
        async attach(r) {
          // Joined at the first attach, after its stream has subscribed: no notify is missed between the read and the LISTEN.
          await (held.ready ?? join(held));
          if (released) return;
          if (!held.sanitizer) {
            // The paper is gone.
            r.end();
            return;
          }
          if (!held.stateLine) {
            const state = measure(held, held.sanitizer);
            // The view named: a tab that applied the public one must never edit that document (provider.ts).
            held.stateLine = line({ type: 'state', update: b64(state), seq: held.seq, view: held.view });
          }
          reader = r;
          r.write(held.stateLine);
          // A refused write drops the stream, whose release() ran before this.
          if (!released) held.readers.add(r);
        },
        resync: () => resync(held),
        release() {
          if (released) return;
          released = true;
          if (reader) held.readers.delete(reader);
          if (--held.holds === 0) teardown(held);
        },
      };
    },
    get bytes() {
      return total;
    },
    get size() {
      return projections.size;
    },
  };
}
