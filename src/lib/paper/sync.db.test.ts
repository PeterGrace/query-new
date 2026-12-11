import { afterAll, beforeAll, describe, expect, it, vi } from 'vitest';

/**
 * Paper storage against a real, migrated Postgres: appends commit in seq
 * order, readers never receive deleted text, restore keeps what it replaces,
 * and a duplicate gets its own images. The unit suite has no database, so
 * this runs only with PAPER_DB_TESTS=1 and a database configured.
 */
describe.runIf(process.env.PAPER_DB_TESTS === '1')('paper storage against Postgres', async () => {
  const Y = await import('yjs');
  const { and, eq, inArray, sql } = await import('drizzle-orm');
  const { db, getPool } = await import('@/lib/db');
  const { PAPER_EVENTS_CHANNEL } = await import('@/lib/db/pg-notify');
  const { organizations, orgMemberships, paperAssets, paperUpdates, paperVersions, papers, profiles, sessions } = await import('@/lib/db/schema');
  const { createPaper } = await import('./service');
  const { appendUpdate, MAX_PAPER_BYTES, PaperTooLargeError, readPaperJSON, readPaperState, readUpdatesSince, saveVersion } = await import('./sync');
  const { restoreVersion } = await import('./restore');
  const { createPaperComment, deletePaperComment } = await import('./comments');
  const { artifactComments } = await import('@/lib/db/schema');
  const { markdownToBlocks } = await import('./markdown');
  const { docFromUpdate, fragmentOf } = await import('./ydoc');
  // A second replica: its own module instance, so its own in-memory append
  // queue; only the database orders its appends against this one's.
  vi.resetModules();
  const replica = { sync: await import('./sync'), restore: await import('./restore') };

  const run = crypto.randomUUID().slice(0, 8);
  let orgId = '';
  let userId = '';

  beforeAll(async () => {
    const [org] = await db.insert(organizations).values({ slug: `paper-${run}`, name: `Paper ${run}` }).returning({ id: organizations.id });
    orgId = org.id;
    const [user] = await db.insert(profiles).values({ email: `paper-${run}@example.test` }).returning({ id: profiles.id });
    userId = user.id;
    await db.insert(orgMemberships).values({ orgId, profileId: userId, role: 'owner' });
  });

  afterAll(async () => {
    if (orgId) {
      // Papers first (their updates, versions and assets cascade), then their sessions.
      await db.delete(papers).where(eq(papers.orgId, orgId));
      await db.delete(sessions).where(eq(sessions.orgId, orgId));
      await db.delete(orgMemberships).where(eq(orgMemberships.orgId, orgId));
      await db.delete(organizations).where(eq(organizations.id, orgId));
    }
    if (userId) await db.delete(profiles).where(eq(profiles.id, userId));
  });

  /** A client's edit to the paper's current state, as the browser would send it. */
  async function edit(paperId: string, change: (doc: InstanceType<typeof Y.Doc>) => void, append = appendUpdate): Promise<number> {
    const state = await readPaperState(paperId, orgId);
    const doc = docFromUpdate(state!.update);
    const before = Y.encodeStateVector(doc);
    change(doc);
    return append({ paperId, orgId, update: Y.encodeStateAsUpdate(doc, before), clientId: `test-${crypto.randomUUID()}`, userId });
  }

  function appendParagraph(doc: InstanceType<typeof Y.Doc>, text: string) {
    const p = new Y.XmlElement('paragraph');
    p.insert(0, [new Y.XmlText(text)]);
    fragmentOf(doc).push([p]);
  }

  it('notifies concurrent appends in seq order', async () => {
    const paper = await createPaper({ userId, orgId, title: 'Order', markdown: 'Start' });
    const listener = await getPool().connect();
    const seen: number[] = [];
    try {
      listener.on('notification', (msg) => {
        const event = JSON.parse(msg.payload ?? '{}') as { paperId?: string; seq?: number };
        if (event.paperId === paper.id && typeof event.seq === 'number') seen.push(event.seq);
      });
      await listener.query(`LISTEN ${PAPER_EVENTS_CHANNEL}`);
      const seqs = await Promise.all(Array.from({ length: 20 }, (_, i) => edit(paper.id, (doc) => appendParagraph(doc, `line ${i}`))));
      await new Promise((r) => setTimeout(r, 300));
      expect(seen).toHaveLength(20);
      expect(seen).toEqual([...seqs].sort((a, b) => a - b));
    } finally {
      await listener.query(`UNLISTEN ${PAPER_EVENTS_CHANNEL}`).catch(() => {});
      listener.release();
    }
  });

  it('orders appends from two replicas by the database lock alone', async () => {
    const paper = await createPaper({ userId, orgId, title: 'Replicas', markdown: 'Start' });
    const listener = await getPool().connect();
    const holder = await getPool().connect();
    const seen: number[] = [];
    try {
      listener.on('notification', (msg) => {
        const event = JSON.parse(msg.payload ?? '{}') as { paperId?: string; seq?: number };
        if (event.paperId === paper.id && typeof event.seq === 'number') seen.push(event.seq);
      });
      await listener.query(`LISTEN ${PAPER_EVENTS_CHANNEL}`);
      // Hold the paper's append lock, as a third replica mid-append would.
      await holder.query('BEGIN');
      await holder.query('SELECT pg_advisory_xact_lock(hashtext($1))', [`query-new:paper-append:${paper.id}`]);
      const pending = Array.from({ length: 10 }, (_, i) => edit(paper.id, (doc) => appendParagraph(doc, `line ${i}`), i % 2 ? appendUpdate : replica.sync.appendUpdate));
      await new Promise((r) => setTimeout(r, 500));
      // Without the lock, each replica's first append would have committed by now.
      expect(seen).toEqual([]);
      await holder.query('COMMIT');
      const seqs = await Promise.all(pending);
      await new Promise((r) => setTimeout(r, 300));
      expect(seen).toHaveLength(10);
      expect(seen).toEqual([...seqs].sort((a, b) => a - b));
    } finally {
      await holder.query('ROLLBACK').catch(() => {});
      holder.release();
      await listener.query(`UNLISTEN ${PAPER_EVENTS_CHANNEL}`).catch(() => {});
      listener.release();
    }
  });

  it('never sends a reader text that was deleted before they joined', async () => {
    const paper = await createPaper({ userId, orgId, title: 'Secrets', markdown: 'Public text' });
    await edit(paper.id, (doc) => appendParagraph(doc, 'SECRET-TOKEN-123'));
    await edit(paper.id, (doc) => {
      const fragment = fragmentOf(doc);
      fragment.delete(fragment.length - 1, 1);
    });
    const state = await readPaperState(paper.id, orgId);
    expect(Buffer.from(state!.update).includes('SECRET-TOKEN-123')).toBe(false);
    expect(JSON.stringify(await readPaperJSON(paper.id, orgId))).toContain('Public text');
  });

  it('saves the content it replaces before restoring a version', async () => {
    const paper = await createPaper({ userId, orgId, title: 'Restore', markdown: 'First draft' });
    await edit(paper.id, (doc) => appendParagraph(doc, 'Unsaved edit'));
    const [baseline] = await db.select().from(paperVersions).where(and(eq(paperVersions.paperId, paper.id), eq(paperVersions.orgId, orgId)));
    await restoreVersion({ paperId: paper.id, orgId, userId, version: baseline });
    const versions = await db.select().from(paperVersions).where(and(eq(paperVersions.paperId, paper.id), eq(paperVersions.orgId, orgId))).orderBy(paperVersions.versionNumber);
    expect(versions.map((v) => v.label)).toEqual(['Created', 'Before restoring version 1', 'Restored version 1']);
    expect(versions[1].contentText).toContain('Unsaved edit');
    expect(versions[2].contentText).not.toContain('Unsaved edit');
  });

  it('runs concurrent restores one after another', async () => {
    const paper = await createPaper({ userId, orgId, title: 'Restores', markdown: 'Alpha' });
    await saveVersion({ paperId: paper.id, orgId, authorKind: 'user', authorUserId: userId, content: { type: 'doc', content: markdownToBlocks('Beta') } });
    const saved = await db.select().from(paperVersions).where(and(eq(paperVersions.paperId, paper.id), eq(paperVersions.orgId, orgId))).orderBy(paperVersions.versionNumber);
    // Half from the other replica: its restores don't queue behind this one's in memory.
    await Promise.all([saved[0], saved[1], saved[0], saved[1]].map((version, i) => (i % 2 ? restoreVersion : replica.restore.restoreVersion)({ paperId: paper.id, orgId, userId, version })));

    // One version's content, not both merged.
    const text = JSON.stringify(await readPaperJSON(paper.id, orgId));
    expect(text.includes('Alpha') !== text.includes('Beta')).toBe(true);
    const versions = await db.select().from(paperVersions).where(and(eq(paperVersions.paperId, paper.id), eq(paperVersions.orgId, orgId))).orderBy(paperVersions.versionNumber);
    expect(versions.map((v) => v.versionNumber)).toEqual(Array.from({ length: 10 }, (_, i) => i + 1));
    const restores = versions.slice(2);
    for (let i = 0; i < restores.length; i += 2) {
      const n = restores[i].label!.match(/^Before restoring version (\d)$/)![1];
      expect(restores[i + 1].label).toBe(`Restored version ${n}`);
      expect(restores[i + 1].contentText).toBe(n === '1' ? 'Alpha' : 'Beta');
      // Each restore saved what the previous one left.
      if (i > 0) expect(restores[i].contentText).toBe(restores[i - 1].contentText);
    }
  });

  it('numbers concurrent versions without a collision', async () => {
    const paper = await createPaper({ userId, orgId, title: 'Versions', markdown: 'Text' });
    const ids = await Promise.all(Array.from({ length: 8 }, () => saveVersion({ paperId: paper.id, orgId, authorKind: 'user', authorUserId: userId })));
    expect(ids.every(Boolean)).toBe(true);
    const versions = await db.select({ n: paperVersions.versionNumber }).from(paperVersions).where(and(eq(paperVersions.paperId, paper.id), eq(paperVersions.orgId, orgId))).orderBy(paperVersions.versionNumber);
    expect(versions.map((v) => v.n)).toEqual(Array.from({ length: 9 }, (_, i) => i + 1));
  });

  /** Pads the paper's snapshot with a text outside the editor's fragment until it holds about `bytes`. */
  async function padSnapshot(paperId: string, bytes: number): Promise<number> {
    const state = await readPaperState(paperId, orgId);
    const doc = docFromUpdate(state!.update);
    doc.getText('pad').insert(0, 'x'.repeat(bytes - state!.update.length - 64));
    const update = Y.encodeStateAsUpdate(doc);
    await db.update(papers).set({ ydocState: Buffer.from(update), stateSeq: state!.seq }).where(and(eq(papers.id, paperId), eq(papers.orgId, orgId)));
    return update.length;
  }

  it('refuses an append past the size limit', async () => {
    const paper = await createPaper({ userId, orgId, title: 'Big', markdown: 'Start' });
    const size = await padSnapshot(paper.id, MAX_PAPER_BYTES - 1000);
    expect(size).toBeLessThanOrEqual(MAX_PAPER_BYTES - 1000);
    await expect(edit(paper.id, (doc) => appendParagraph(doc, 'y'.repeat(2000)))).rejects.toBeInstanceOf(PaperTooLargeError);
    await expect(edit(paper.id, (doc) => appendParagraph(doc, 'small'))).resolves.toBeGreaterThan(0);
  }, 30_000);

  it('compacts away deleted content before refusing an append', async () => {
    const paper = await createPaper({ userId, orgId, title: 'Compact', markdown: 'Start' });
    await padSnapshot(paper.id, MAX_PAPER_BYTES - 3 * 1024 * 1024);
    await edit(paper.id, (doc) => appendParagraph(doc, 'd'.repeat(1.5 * 1024 * 1024)));
    await edit(paper.id, (doc) => {
      const fragment = fragmentOf(doc);
      fragment.delete(fragment.length - 1, 1);
    });
    // 1.5 MB more fits only once the deleted 1.5 MB is compacted away.
    await expect(edit(paper.id, (doc) => appendParagraph(doc, 'k'.repeat(1.5 * 1024 * 1024)))).resolves.toBeGreaterThan(0);
    const [row] = await db.select({ stateSeq: papers.stateSeq }).from(papers).where(eq(papers.id, paper.id));
    expect(row.stateSeq).toBeGreaterThan(0);
  }, 30_000);

  it('restores a smaller version near the size limit, compacted before it commits', async () => {
    const MB = 1024 * 1024;
    const paper = await createPaper({ userId, orgId, title: 'Near the limit', markdown: 'Start' });
    await padSnapshot(paper.id, MAX_PAPER_BYTES - 4 * MB);
    await edit(paper.id, (doc) => appendParagraph(doc, 'v'.repeat(1.5 * MB)));
    const versionId = await saveVersion({ paperId: paper.id, orgId, authorKind: 'user', authorUserId: userId });
    await edit(paper.id, (doc) => {
      const fragment = fragmentOf(doc);
      fragment.delete(fragment.length - 1, 1);
      appendParagraph(doc, 'w'.repeat(1.5 * MB));
    });
    // Stored: about the limit less 1 MB, with the deleted v's still in their
    // row. The restore's diff carries v's 1.5 MB again, but leaves 2.5 MB free.
    const before = await readPaperState(paper.id, orgId);
    const [version] = await db.select().from(paperVersions).where(eq(paperVersions.id, versionId!));
    await restoreVersion({ paperId: paper.id, orgId, userId, version });

    const text = JSON.stringify(await readPaperJSON(paper.id, orgId));
    expect(text).toContain('vvvv');
    expect(text).not.toContain('wwww');
    expect(await db.select({ seq: paperUpdates.seq }).from(paperUpdates).where(eq(paperUpdates.paperId, paper.id))).toHaveLength(0);
    const [row] = await db.select({ stateSeq: papers.stateSeq, bytes: sql<string>`octet_length(${papers.ydocState})` }).from(papers).where(eq(papers.id, paper.id));
    expect(Number(row.bytes)).toBeLessThan(MAX_PAPER_BYTES - 2 * MB);
    // A stream that had read up to before the restore gets the whole state; one at the restore needs nothing.
    expect(row.stateSeq).toBeGreaterThan(before!.seq);
    expect(await readUpdatesSince(paper.id, orgId, before!.seq)).toBeNull();
    expect(await readUpdatesSince(paper.id, orgId, row.stateSeq)).toEqual([]);
    // Edits go on from there.
    await expect(edit(paper.id, (doc) => appendParagraph(doc, 'after'))).resolves.toBeGreaterThan(row.stateSeq);
  }, 60_000);

  it('copies the images a duplicate uses to the copy', async () => {
    const source = await createPaper({ userId, orgId, title: 'Source' });
    const [asset] = await db
      .insert(paperAssets)
      .values({ paperId: source.id, orgId, content: Buffer.from([0x89, 0x50, 0x4e, 0x47]), contentType: 'image/png', sha256: 'x', bytes: 4, createdBy: userId })
      .returning({ id: paperAssets.id });
    const content = { type: 'doc', content: [...markdownToBlocks('Chart below'), { type: 'image', attrs: { assetId: asset.id, src: `/api/papers/${source.id}/assets/${asset.id}`, alt: 'chart' } }] };
    const copy = await createPaper({ userId, orgId, title: 'Copy', content, copyAssetsFrom: source.id });

    const copied = await db.select({ id: paperAssets.id }).from(paperAssets).where(and(eq(paperAssets.paperId, copy.id), eq(paperAssets.orgId, orgId)));
    expect(copied).toHaveLength(1);
    expect(copied[0].id).not.toBe(asset.id);
    const image = (await readPaperJSON(copy.id, orgId))!.content!.find((n) => n.type === 'image')!;
    expect(image.attrs).toMatchObject({ assetId: copied[0].id, src: `/api/papers/${copy.id}/assets/${copied[0].id}` });
    // The source keeps its own.
    expect(await db.select({ id: paperAssets.id }).from(paperAssets).where(inArray(paperAssets.paperId, [source.id]))).toHaveLength(1);
  });
  it("deletes a reply that commits while its thread is being deleted, rather than leaving it orphaned", async () => {
    const paper = await createPaper({ userId, orgId, title: 'Threads', markdown: 'Text' });
    const root = await createPaperComment({ paperId: paper.id, orgId, author: { id: userId, email: `paper-${run}@example.test` }, content: 'Thread' });
    if (!root.ok) throw new Error(root.error);
    // A reply holding the thread's row lock, as createPaperComment does, until the test lets it insert.
    let locked!: () => void;
    const isLocked = new Promise<void>((r) => (locked = r));
    let insert!: () => void;
    const mayInsert = new Promise<void>((r) => (insert = r));
    const replying = db.transaction(async (tx) => {
      await tx.select({ id: artifactComments.id }).from(artifactComments).where(eq(artifactComments.id, root.comment.id)).for('update');
      locked();
      await mayInsert;
      await tx.insert(artifactComments).values({ paperId: paper.id, userId, content: 'Late reply', parentId: root.comment.id });
    });
    await isLocked;
    const deleting = deletePaperComment(paper.id, root.comment.id);
    // Without the lock the delete has removed the (no) replies by now, and waits only to delete the thread.
    await new Promise((r) => setTimeout(r, 300));
    insert();
    await replying;
    await deleting;
    const left = await db.select({ id: artifactComments.id }).from(artifactComments).where(eq(artifactComments.paperId, paper.id));
    expect(left).toEqual([]);
  });
});
