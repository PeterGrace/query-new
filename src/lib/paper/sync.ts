import * as Y from 'yjs';
import { and, asc, count, desc, eq, gt, lte, sql } from 'drizzle-orm';
import { db } from '@/lib/db';
import { PAPER_EVENTS_CHANNEL, type PaperEvent } from '@/lib/db/pg-notify';
import { paperUpdates, papers, paperVersions, type PaperVersionAuthorKind } from '@/lib/db/schema';
import { canonicalJSON, docFromUpdate, docToJSON, excerptOf, jsonToUpdate, plainText } from './ydoc';
import { keyedQueue } from './paper-queue';
import type { PMNode } from './types';
import { assertPaperStructure, MAX_PAPER_BYTES, PaperTooLargeError } from './structure';

export { MAX_PAPER_BYTES, PaperTooLargeError };

// A paper's Yjs document in Postgres. Every edit is appended to paper_updates
// and announced on PAPER_EVENTS_CHANNEL with its seq only (NOTIFY is capped at
// 8000 bytes; one paste can be more). Streams then read the rows. Compaction
// folds old rows into papers.ydoc_state; a stream that falls behind it is sent
// the whole state again, which Yjs merges idempotently.

/** One client's update; bigger edits are refused (a pasted image is an asset, not doc content). */
export const MAX_UPDATE_BYTES = 2 * 1024 * 1024;
/** Rows kept before compaction folds them into the snapshot. */
const COMPACT_AFTER_ROWS = 300;
export const COMPACT_AFTER_BYTES = 4 * 1024 * 1024;

export function compactionDue(rows: number, bytes: number): boolean {
  return rows >= COMPACT_AFTER_ROWS || bytes >= COMPACT_AFTER_BYTES;
}
/** An automatic version is saved after this long since the last one, when the paper changed. */
const AUTO_VERSION_MS = 10 * 60 * 1000;

type PaperTx = Parameters<Parameters<typeof db.transaction>[0]>[0];

/**
 * Whether an append leaves the paper within MAX_PAPER_BYTES. With `result`,
 * the size of the document after the update (a restore has it), its
 * deletions count too: the append then compacts to it before committing.
 */
export function appendFits(size: { result: number } | { snapshot: number; rows: number; update: number }): boolean {
  if ('result' in size) return size.result <= MAX_PAPER_BYTES;
  return size.snapshot + size.rows + size.update <= MAX_PAPER_BYTES;
}

// Per-paper transaction locks, always taken in this order: restore, append,
// version, then the papers row (compaction and content_text take only the
// row; a restore compacts last, in its own transaction), so no two writers
// wait on each other.
async function lockPaper(tx: PaperTx, kind: 'restore' | 'append' | 'version', paperId: string): Promise<void> {
  await tx.execute(sql`SELECT pg_advisory_xact_lock(hashtext(${`query-new:paper-${kind}:${paperId}`}))`);
}

export async function notifyPaper(event: PaperEvent): Promise<void> {
  await db.execute(sql`SELECT pg_notify(${PAPER_EVENTS_CHANNEL}, ${JSON.stringify(event)})`);
}

export interface PaperState {
  /** The whole document as one update. */
  update: Uint8Array;
  /** The newest seq it includes. */
  seq: number;
  /** papers.state_seq at the read: updates at or below it may already be compacted away. */
  stateSeq: number;
}

// Encoded state and JSON only, never a retained Y.Doc. Limits are per process.
const materialized = new Map<string, { state: PaperState; json?: PMNode; bytes: number }>();
const CACHE_BYTES = 64 * 1024 * 1024;

function cacheKey(paperId: string, orgId: string): string {
  return `${orgId}:${paperId}`;
}

function trimCache(): void {
  let bytes = [...materialized.values()].reduce((n, entry) => n + entry.bytes, 0);
  while (materialized.size > 16 || bytes > CACHE_BYTES) {
    const key = materialized.keys().next().value!;
    bytes -= materialized.get(key)!.bytes;
    materialized.delete(key);
  }
}

/**
 * The paper's full state: the snapshot plus every later row, read in one
 * repeatable-read transaction so a compaction committing meanwhile can't
 * delete rows between the two reads.
 */
export async function readPaperState(paperId: string, orgId: string): Promise<PaperState | null> {
  const state = await db.transaction((tx) => readStateIn(tx, paperId, orgId, false), { isolationLevel: 'repeatable read' });
  return state ? { ...state, update: state.update.slice() } : null;
}

/** With `lockRow`, holds the papers row so no compaction commits between the two reads. */
async function readStateIn(tx: PaperTx, paperId: string, orgId: string, lockRow: boolean): Promise<PaperState | null> {
  const query = tx.select({ ydocState: papers.ydocState, stateSeq: papers.stateSeq }).from(papers).where(and(eq(papers.id, paperId), eq(papers.orgId, orgId)));
  const [paper] = lockRow ? await query.for('update') : await query;
  if (!paper) {
    materialized.delete(cacheKey(paperId, orgId));
    return null;
  }
  const rows = await tx
    .select({ seq: paperUpdates.seq, update: paperUpdates.update })
    .from(paperUpdates)
    .where(and(eq(paperUpdates.paperId, paperId), eq(paperUpdates.orgId, orgId), gt(paperUpdates.seq, paper.stateSeq)))
    .orderBy(asc(paperUpdates.seq));
  const key = cacheKey(paperId, orgId);
  const seq = rows.at(-1)?.seq ?? paper.stateSeq;
  const cached = materialized.get(key);
  if (cached && cached.state.seq === seq && cached.state.stateSeq === paper.stateSeq) {
    materialized.delete(key);
    materialized.set(key, cached);
    return cached.state;
  }
  const parts = [paper.ydocState, ...rows.map((r) => r.update)].filter((p): p is Buffer => !!p && p.length > 0).map((p) => new Uint8Array(p));
  // Merged rows still carry the content of deleted text; re-encoding through
  // a doc drops it (as compaction does), so a reader who joins later, such
  // as a public-link reader, never receives what was deleted before.
  // The snapshot alone is already re-encoded.
  const update =
    parts.length === 0 ? Y.encodeStateAsUpdate(new Y.Doc()) : parts.length === 1 && rows.length === 0 ? parts[0] : Y.encodeStateAsUpdate(docFromUpdate(Y.mergeUpdates(parts)));
  const state = { update, seq, stateSeq: paper.stateSeq };
  materialized.delete(key);
  materialized.set(key, { state, bytes: update.byteLength });
  trimCache();
  return state;
}

/** Rows after `seq`, or null when some were compacted away (send the whole state instead). */
export async function readUpdatesSince(paperId: string, orgId: string, seq: number): Promise<Array<{ seq: number; update: Uint8Array; clientId: string }> | null> {
  return db.transaction(
    async (tx) => {
      const [paper] = await tx.select({ stateSeq: papers.stateSeq }).from(papers).where(and(eq(papers.id, paperId), eq(papers.orgId, orgId)));
      if (!paper || paper.stateSeq > seq) return null;
      const rows = await tx
        .select({ seq: paperUpdates.seq, update: paperUpdates.update, clientId: paperUpdates.clientId })
        .from(paperUpdates)
        .where(and(eq(paperUpdates.paperId, paperId), eq(paperUpdates.orgId, orgId), gt(paperUpdates.seq, seq)))
        .orderBy(asc(paperUpdates.seq));
      return rows.map((r) => ({ seq: r.seq, update: new Uint8Array(r.update), clientId: r.clientId }));
    },
    { isolationLevel: 'repeatable read' },
  );
}

export interface AppendInput {
  paperId: string;
  orgId: string;
  update: Uint8Array;
  clientId: string;
  userId?: string | null;
  runId?: string | null;
}

// One append per paper at a time in this process, queued before it takes a
// pool connection: concurrent POSTs to one paper would otherwise each hold one
// while waiting on the advisory lock. The lock still orders replicas.
const appendQueue = keyedQueue();

/** Stores one update and tells every stream. Returns its seq. Throws PaperTooLargeError past MAX_PAPER_BYTES. */
export async function appendUpdate(input: AppendInput): Promise<number> {
  let seq: number;
  try {
    seq = await appendQueue.run(input.paperId, () => db.transaction((tx) => insertUpdate(tx, input)));
  } catch (err) {
    if (!(err instanceof PaperTooLargeError && err.compactable)) throw err;
    // Rows still hold deleted content until compaction drops it; without this a
    // paper under 300 rows would stay refused until some other edit compacts it.
    await compactPaper(input.paperId, input.orgId);
    seq = await appendQueue.run(input.paperId, () => db.transaction((tx) => insertUpdate(tx, input)));
  }
  await afterInsert(input);
  return seq;
}

/** `resultBytes`: the document's size after this update, judged instead of what's stored (see appendFits). */
async function insertUpdate(tx: PaperTx, input: AppendInput, resultBytes?: number): Promise<number> {
  // One append per paper at a time, NOTIFY inside the transaction: seqs then
  // commit in order, and a stream that has read seq N never later meets a
  // smaller one it would skip (bigserial hands out seqs in call order, not
  // commit order).
  await lockPaper(tx, 'append', input.paperId);
  if (resultBytes !== undefined) {
    if (!appendFits({ result: resultBytes })) throw new PaperTooLargeError();
  } else {
    // One statement, so a compaction committing meanwhile is counted before or after, never half.
    // octet_length reads a toasted value's length without fetching it.
    const [stored] = await tx
      .select({
        snapshot: sql<string>`coalesce(octet_length(${papers.ydocState}), 0)`,
        rows: sql<string>`coalesce((SELECT sum(octet_length(${paperUpdates.update})) FROM ${paperUpdates} WHERE ${paperUpdates.paperId} = ${papers.id} AND ${paperUpdates.orgId} = ${papers.orgId} AND ${paperUpdates.seq} > ${papers.stateSeq}), 0)`,
      })
      .from(papers)
      .where(and(eq(papers.id, input.paperId), eq(papers.orgId, input.orgId)));
    if (stored && !appendFits({ snapshot: Number(stored.snapshot), rows: Number(stored.rows), update: input.update.length })) throw new PaperTooLargeError(Number(stored.rows) > 0);
  }
  // The append advisory lock orders this check with every writer, across replicas.
  const state = await readStateIn(tx, input.paperId, input.orgId, true);
  if (!state) throw new Error('Paper not found');
  assertPaperStructure(state.update, input.update);
  const [row] = await tx
    .insert(paperUpdates)
    .values({
      paperId: input.paperId,
      orgId: input.orgId,
      update: Buffer.from(input.update),
      clientId: input.clientId,
      userId: input.userId ?? null,
      runId: input.runId ?? null,
    })
    .returning({ seq: paperUpdates.seq });
  const event: PaperEvent = { paperId: input.paperId, kind: 'update', seq: row.seq, clientId: input.clientId };
  await tx.execute(sql`SELECT pg_notify(${PAPER_EVENTS_CHANNEL}, ${JSON.stringify(event)})`);
  return row.seq;
}

/** After the append committed: on its own connection, so it never waits on a lock its caller holds. */
async function afterInsert(input: AppendInput): Promise<void> {
  materialized.delete(cacheKey(input.paperId, input.orgId));
  // Throttled: one write per paper per 30 s is enough for "edited 2 min ago".
  // Logged, not thrown: the update is stored, and a 500 would have /sync's
  // client send it again, or a restore's caller restore again.
  await db
    .update(papers)
    .set({ updatedAt: new Date(), ...(input.userId ? { lastEditedBy: input.userId } : {}) })
    .where(and(eq(papers.id, input.paperId), eq(papers.orgId, input.orgId), sql`${papers.updatedAt} < now() - interval '30 seconds'`))
    .catch((err) => console.error(`[paper] updatedAt write failed for ${input.paperId}:`, err));
  void afterAppend(input.paperId, input.orgId).catch((err) => console.error(`[paper] housekeeping failed for ${input.paperId}:`, err));
}

export interface LockedPaper {
  /** The state as of the locks: nothing appends or compacts until the transaction ends. */
  state: PaperState;
  /**
   * `resultBytes`: the whole document after this update, re-encoded. The
   * size is judged by it, and the rows are compacted to it before the commit.
   */
  append(input: Omit<AppendInput, 'paperId' | 'orgId'> & { resultBytes: number }): Promise<number>;
  saveVersion(input: Omit<SaveVersionInput, 'paperId' | 'orgId' | 'content'> & { content: PMNode }): Promise<string>;
}

/**
 * Runs `body` in one transaction holding every lock on the paper, so the state
 * it reads is the one its append applies to and its versions are numbered in
 * a row: a restore. Concurrent ones run one after another, across replicas.
 */
export async function withPaperLocked<T>(paperId: string, orgId: string, body: (paper: LockedPaper) => Promise<T>): Promise<T> {
  const appended: AppendInput[] = [];
  // Read committed, not repeatable read: there the snapshot would be taken at
  // the first lock wait, so the reads after it would miss what committed meanwhile.
  const result = await appendQueue.run(paperId, () =>
    db.transaction(async (tx) => {
      await lockPaper(tx, 'restore', paperId);
      await lockPaper(tx, 'append', paperId);
      await lockPaper(tx, 'version', paperId);
      const state = await readStateIn(tx, paperId, orgId, true);
      if (!state) throw new Error('Paper not found');
      return body({
        state,
        append: async ({ resultBytes, ...input }) => {
          const full = { ...input, paperId, orgId };
          const seq = await insertUpdate(tx, full, resultBytes);
          // In this transaction, which already holds the papers row:
          // compactPaper's own connection would wait on it for good. Streams
          // behind the new state_seq get the whole state.
          await compactIn(tx, paperId, orgId);
          appended.push(full);
          return seq;
        },
        saveVersion: (input) => insertVersion(tx, { ...input, paperId, orgId }, input.content),
      });
    }),
  );
  for (const input of appended) await afterInsert(input);
  return result;
}

const HOUSEKEEPING_MS = 20_000;
const lastHousekeeping = new Map<string, number>();
const pendingHousekeeping = new Map<string, ReturnType<typeof setTimeout>>();

/**
 * Compaction, content_text and automatic versions, at most every 20 s per
 * paper and replica. An edit inside the window schedules one at its end, so
 * the last edits of a burst are covered too.
 */
async function afterAppend(paperId: string, orgId: string): Promise<void> {
  const now = Date.now();
  const last = lastHousekeeping.get(paperId) ?? 0;
  if (last > now - HOUSEKEEPING_MS) {
    if (!pendingHousekeeping.has(paperId)) {
      const timer = setTimeout(() => {
        pendingHousekeeping.delete(paperId);
        void afterAppend(paperId, orgId).catch((err) => console.error(`[paper] housekeeping failed for ${paperId}:`, err));
      }, last + HOUSEKEEPING_MS - now + 50);
      timer.unref?.();
      pendingHousekeeping.set(paperId, timer);
    }
    return;
  }
  lastHousekeeping.set(paperId, now);
  if (lastHousekeeping.size > 5000) lastHousekeeping.clear();
  const [{ n, bytes }] = await db.select({ n: count(), bytes: sql<string>`coalesce(sum(octet_length(${paperUpdates.update})), 0)` }).from(paperUpdates).innerJoin(papers, and(eq(papers.id, paperUpdates.paperId), eq(papers.orgId, paperUpdates.orgId))).where(and(eq(paperUpdates.paperId, paperId), eq(paperUpdates.orgId, orgId), gt(paperUpdates.seq, papers.stateSeq)));
  // Compaction refreshes content_text itself; otherwise refresh it here, so the
  // list's excerpt and search follow the paper within the 20 s.
  if (compactionDue(n, Number(bytes))) await compactPaper(paperId, orgId);
  else await refreshContentText(paperId, orgId);
  await maybeAutoVersion(paperId, orgId);
}

/**
 * Folds every row into papers.ydoc_state, under a row lock so two replicas
 * don't compact the same rows. Also refreshes content_text.
 */
export async function compactPaper(paperId: string, orgId: string): Promise<void> {
  await db.transaction((tx) => compactIn(tx, paperId, orgId));
}

async function compactIn(tx: PaperTx, paperId: string, orgId: string): Promise<void> {
  const [paper] = await tx.select({ ydocState: papers.ydocState, stateSeq: papers.stateSeq }).from(papers).where(and(eq(papers.id, paperId), eq(papers.orgId, orgId))).for('update');
  if (!paper) return;
  const rows = await tx
    .select({ seq: paperUpdates.seq, update: paperUpdates.update })
    .from(paperUpdates)
    .where(and(eq(paperUpdates.paperId, paperId), eq(paperUpdates.orgId, orgId), gt(paperUpdates.seq, paper.stateSeq)))
    .orderBy(asc(paperUpdates.seq));
  if (rows.length === 0) return;
  const parts = [paper.ydocState, ...rows.map((r) => r.update)].filter((p): p is Buffer => !!p && p.length > 0).map((p) => new Uint8Array(p));
  // Re-encoding drops the deleted content's history the updates carried.
  const merged = Y.encodeStateAsUpdate(docFromUpdate(Y.mergeUpdates(parts)));
  const maxSeq = rows.at(-1)!.seq;
  await tx
    .update(papers)
    .set({ ydocState: Buffer.from(merged), stateSeq: maxSeq, contentText: plainText(docToJSON(docFromUpdate(merged))) })
    .where(and(eq(papers.id, paperId), eq(papers.orgId, orgId)));
  await tx.delete(paperUpdates).where(and(eq(paperUpdates.paperId, paperId), eq(paperUpdates.orgId, orgId), lte(paperUpdates.seq, maxSeq)));
}

/** The paper's current content as ProseMirror JSON. */
export async function readPaperJSON(paperId: string, orgId: string): Promise<PMNode | null> {
  const state = await readPaperState(paperId, orgId);
  if (!state) return null;
  const entry = materialized.get(cacheKey(paperId, orgId));
  if (entry && entry.state.seq === state.seq && entry.state.stateSeq === state.stateSeq) {
    if (!entry.json) {
      const doc = docFromUpdate(state.update);
      try { entry.json = docToJSON(doc); } finally { doc.destroy(); }
      entry.bytes += Buffer.byteLength(JSON.stringify(entry.json));
      trimCache();
    }
    return structuredClone(entry.json);
  }
  const doc = docFromUpdate(state.update);
  try { return docToJSON(doc); } finally { doc.destroy(); }
}

export async function refreshContentText(paperId: string, orgId: string): Promise<string> {
  const json = await readPaperJSON(paperId, orgId);
  const text = json ? plainText(json) : '';
  await db.update(papers).set({ contentText: text }).where(and(eq(papers.id, paperId), eq(papers.orgId, orgId)));
  return text;
}

export interface SaveVersionInput {
  paperId: string;
  orgId: string;
  authorKind: PaperVersionAuthorKind;
  authorUserId?: string | null;
  runId?: string | null;
  label?: string | null;
  /** Defaults to the paper's current content. */
  content?: PMNode;
}

/** Saves a version, numbered after the latest. */
export async function saveVersion(input: SaveVersionInput): Promise<string | null> {
  const content = input.content ?? (await readPaperJSON(input.paperId, input.orgId));
  if (!content) return null;
  return db.transaction((tx) => insertVersion(tx, input, content));
}

/**
 * A person's save: none when the latest version already has this content
 * (its id is returned, with created false), so saving again and again can't
 * fill the history with copies of one document.
 */
export async function saveVersionIfChanged(input: SaveVersionInput & { content: PMNode }): Promise<{ id: string; created: boolean }> {
  return db.transaction(async (tx) => {
    await lockPaper(tx, 'version', input.paperId);
    const [latest] = await tx
      .select({ id: paperVersions.id, content: paperVersions.content })
      .from(paperVersions)
      .where(and(eq(paperVersions.paperId, input.paperId), eq(paperVersions.orgId, input.orgId)))
      .orderBy(desc(paperVersions.versionNumber))
      .limit(1);
    if (latest && canonicalJSON(latest.content) === canonicalJSON(input.content)) return { id: latest.id, created: false };
    return { id: await insertVersion(tx, input, input.content), created: true };
  });
}

async function insertVersion(tx: PaperTx, input: SaveVersionInput, content: PMNode): Promise<string> {
  // Numbered under the lock, in the inserting transaction: concurrent saves
  // queue instead of colliding on the unique key.
  await lockPaper(tx, 'version', input.paperId);
  const text = plainText(content);
  const [latest] = await tx
    .select({ n: paperVersions.versionNumber })
    .from(paperVersions)
    .where(and(eq(paperVersions.paperId, input.paperId), eq(paperVersions.orgId, input.orgId)))
    .orderBy(desc(paperVersions.versionNumber))
    .limit(1);
  const [row] = await tx
    .insert(paperVersions)
    .values({
      paperId: input.paperId,
      orgId: input.orgId,
      versionNumber: (latest?.n ?? 0) + 1,
      content: content as unknown as Record<string, unknown>,
      contentText: text,
      authorKind: input.authorKind,
      authorUserId: input.authorUserId ?? null,
      runId: input.runId ?? null,
      label: input.label ?? null,
    })
    .returning({ id: paperVersions.id });
  await tx.update(papers).set({ contentText: text }).where(and(eq(papers.id, input.paperId), eq(papers.orgId, input.orgId)));
  return row.id;
}

async function maybeAutoVersion(paperId: string, orgId: string): Promise<void> {
  const [latest] = await db
    .select({ createdAt: paperVersions.createdAt, content: paperVersions.content })
    .from(paperVersions)
    .where(and(eq(paperVersions.paperId, paperId), eq(paperVersions.orgId, orgId)))
    .orderBy(desc(paperVersions.versionNumber))
    .limit(1);
  if (latest && latest.createdAt.getTime() > Date.now() - AUTO_VERSION_MS) return;
  const content = await readPaperJSON(paperId, orgId);
  if (!content) return;
  if (!autoVersionDue(latest, content)) return;
  await saveVersion({ paperId, orgId, authorKind: 'auto', content });
}

/** Whether the paper changed enough since its latest version, and long enough ago, for an automatic one. */
export function autoVersionDue(latest: { createdAt: Date; content: unknown } | undefined, content: PMNode, now = Date.now()): boolean {
  if (!latest) return true;
  if (latest.createdAt.getTime() > now - AUTO_VERSION_MS) return false;
  // The whole content, not its text: a refreshed chart or a replaced image is a change too.
  return canonicalJSON(content) !== canonicalJSON(latest.content);
}

/** A new paper's first state, written with the row. */
export function initialState(content?: PMNode): Buffer {
  return Buffer.from(jsonToUpdate(content ?? { type: 'doc', content: [{ type: 'paragraph' }] }));
}

export { excerptOf };
