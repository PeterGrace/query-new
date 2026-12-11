import { afterAll, describe, expect, it } from 'vitest';

/**
 * proposals-store's SQL against a real, migrated Postgres: the per-org lock
 * that keeps the pending cap and the duplicate check under concurrent
 * proposals, and the conditional "only from pending" update that lets one of
 * two racing decisions land, rolling a losing accept's save back. Everything
 * runs in an org of its own. The unit suite has no database, so this runs only
 * with ORG_CONFIG_PROPOSALS_DB_TESTS=1 and DATABASE_URL.
 */

describe.runIf(process.env.ORG_CONFIG_PROPOSALS_DB_TESTS === '1')('org config proposals against Postgres', async () => {
  const { db } = await import('@/lib/db');
  const { and, eq, inArray, sql } = await import('drizzle-orm');
  const { auditEvents, orgConfigProposals, orgConfigVersions, organizations, profiles } = await import('@/lib/db/schema');
  const { insertProposal, listPendingProposals } = await import('./proposals-store');
  const { acceptOrgConfigProposal, rejectOrgConfigProposal } = await import('./proposals');
  const { getLatestOrgConfigVersion, seedOrgConfigIfEmpty } = await import('./store');

  const KNOWLEDGE = '## Metrics\n\nRevenue is in USD.\n';
  const created = { users: [] as string[], orgs: [] as string[] };
  const ACTOR = `ocp-${crypto.randomUUID()}@example.test`;

  afterAll(async () => {
    if (created.orgs.length) {
      await db.delete(orgConfigProposals).where(inArray(orgConfigProposals.orgId, created.orgs));
      await db.delete(auditEvents).where(inArray(auditEvents.orgId, created.orgs));
      await db.delete(orgConfigVersions).where(inArray(orgConfigVersions.orgId, created.orgs));
      await db.delete(organizations).where(inArray(organizations.id, created.orgs));
    }
    if (created.users.length) await db.delete(profiles).where(inArray(profiles.id, created.users));
  });

  /** A new org with a saved config, and a user to propose in it. */
  async function org(): Promise<{ orgId: string; userId: string; version: number }> {
    const [o] = await db.insert(organizations).values({ slug: `ocp-${crypto.randomUUID()}`, name: 'Proposals test org' }).returning({ id: organizations.id });
    created.orgs.push(o.id);
    const [p] = await db.insert(profiles).values({ email: `ocp-${crypto.randomUUID()}@example.test` }).returning({ id: profiles.id });
    created.users.push(p.id);
    const seeded = await seedOrgConfigIfEmpty(o.id, { orgYaml: 'org:\n  displayName: Test\n', semanticYaml: '', knowledgeMd: KNOWLEDGE, actor: ACTOR });
    return { orgId: o.id, userId: p.id, version: seeded!.version };
  }

  function row(userId: string, baseVersion: number, content: string) {
    return { file: 'knowledge.md' as const, baseVersion, proposedContent: content, summary: 's', rationale: '', createdByUserId: userId, sessionId: null, messageId: null };
  }
  const audit = { actorEmail: ACTOR, action: 'org_config.proposal_create', metadata: {} };

  async function versionsOf(orgId: string): Promise<number> {
    const [{ n }] = await db.select({ n: sql<number>`count(*)::int` }).from(orgConfigVersions).where(eq(orgConfigVersions.orgId, orgId));
    return n;
  }

  async function statusOf(id: string) {
    const [p] = await db.select({ status: orgConfigProposals.status }).from(orgConfigProposals).where(eq(orgConfigProposals.id, id));
    return p.status;
  }

  async function propose(orgId: string, userId: string, version: number, content: string): Promise<string> {
    const r = await insertProposal(orgId, row(userId, version, content), audit, 20);
    if (r.kind !== 'created') throw new Error(r.kind);
    return r.id;
  }

  it('lets one of two concurrent proposals take the last slot under the cap', async () => {
    const { orgId, userId, version } = await org();
    await propose(orgId, userId, version, `${KNOWLEDGE}\nA.\n`);
    await propose(orgId, userId, version, `${KNOWLEDGE}\nB.\n`);
    for (let round = 0; round < 5; round++) {
      // Cap = pending + 1: exactly one slot left for the two racing inserts.
      const pending = (await listPendingProposals(orgId)).length;
      const results = await Promise.all(
        ['X', 'Y'].map((c) => insertProposal(orgId, row(userId, version, `${KNOWLEDGE}\n${c}${round}.\n`), audit, pending + 1)),
      );
      expect(results.map((r) => r.kind).sort()).toEqual(['cap', 'created']);
      expect((await listPendingProposals(orgId)).length).toBe(pending + 1);
    }
    // Only the created ones were audited.
    const [{ n }] = await db.select({ n: sql<number>`count(*)::int` }).from(auditEvents).where(and(eq(auditEvents.orgId, orgId), eq(auditEvents.action, 'org_config.proposal_create')));
    expect(n).toBe(7);
  });

  it('stores one of two concurrent identical proposals and names it to the other', async () => {
    const { orgId, userId, version } = await org();
    const content = `${KNOWLEDGE}\nSame.\n`;
    const results = await Promise.all([1, 2].map(() => insertProposal(orgId, row(userId, version, content), audit, 20)));
    const createdOne = results.find((r) => r.kind === 'created') as { id: string };
    expect(results.map((r) => r.kind).sort()).toEqual(['created', 'duplicate']);
    expect(results.find((r) => r.kind === 'duplicate')).toEqual({ kind: 'duplicate', id: createdOne.id });
    // Once decided, the same content may be proposed again.
    await rejectOrgConfigProposal(orgId, createdOne.id, ACTOR);
    expect((await insertProposal(orgId, row(userId, version, content), audit, 20)).kind).toBe('created');
  });

  it('accept racing reject: exactly one wins, and a losing accept\'s save is rolled back', async () => {
    const { orgId, userId, version } = await org();
    const id = await propose(orgId, userId, version, `${KNOWLEDGE}\nRaced.\n`);

    // Hold the proposal row, so the accept saves its version and then waits on
    // its update of the proposal inside the save's transaction; reject meanwhile.
    let release!: () => void;
    const gate = new Promise<void>((resolve) => (release = resolve));
    let locked!: () => void;
    const isLocked = new Promise<void>((resolve) => (locked = resolve));
    const rejecter = db.transaction(async (tx) => {
      await tx.select({ id: orgConfigProposals.id }).from(orgConfigProposals).where(eq(orgConfigProposals.id, id)).for('update');
      locked();
      await gate;
      await tx.update(orgConfigProposals).set({ status: 'rejected', decidedBy: ACTOR, decidedAt: new Date() }).where(eq(orgConfigProposals.id, id));
    });
    await isLocked;
    const accepting = acceptOrgConfigProposal(orgId, id, ACTOR);
    // Until the accept is blocked on the row: past its version insert, inside its transaction.
    let blocked = false;
    for (let i = 0; i < 200 && !blocked; i++) {
      const [{ waiting }] = await db.execute<{ waiting: number }>(sql`SELECT count(*)::int AS waiting FROM pg_locks WHERE NOT granted`).then((r) => r.rows);
      blocked = waiting > 0;
      if (!blocked) await new Promise((r) => setTimeout(r, 10));
    }
    // Otherwise the accept would be refused before saving, and the rollback never tested.
    expect(blocked).toBe(true);
    release();
    await rejecter;

    expect(await accepting).toEqual({ kind: 'not-pending', status: 'rejected' });
    expect(await versionsOf(orgId)).toBe(1);
    expect((await getLatestOrgConfigVersion(orgId))!.knowledgeMd).toBe(KNOWLEDGE);
    const accepts = await db.select().from(auditEvents).where(and(eq(auditEvents.orgId, orgId), eq(auditEvents.action, 'org_config.proposal_accept')));
    expect(accepts).toEqual([]);

    // And raced for real, both ways round: one decision lands.
    for (let round = 0; round < 4; round++) {
      const pid = await propose(orgId, userId, (await getLatestOrgConfigVersion(orgId))!.version, `${KNOWLEDGE}\nRound ${round}.\n`);
      const before = await versionsOf(orgId);
      const [a, r] = await Promise.all([acceptOrgConfigProposal(orgId, pid, ACTOR), rejectOrgConfigProposal(orgId, pid, ACTOR)]);
      expect([a.kind === 'accepted', r.kind === 'rejected'].filter(Boolean)).toHaveLength(1);
      expect(await statusOf(pid)).toBe(a.kind === 'accepted' ? 'accepted' : 'rejected');
      expect(await versionsOf(orgId)).toBe(before + (a.kind === 'accepted' ? 1 : 0));
    }
  });

  it('accepts once: two concurrent accepts save one version', async () => {
    const { orgId, userId, version } = await org();
    const id = await propose(orgId, userId, version, `${KNOWLEDGE}\nOnce.\n`);
    const results = await Promise.all([acceptOrgConfigProposal(orgId, id, ACTOR), acceptOrgConfigProposal(orgId, id, ACTOR)]);
    expect(results.filter((r) => r.kind === 'accepted')).toHaveLength(1);
    expect(results.find((r) => r.kind !== 'accepted')).toEqual({ kind: 'not-pending', status: 'accepted' });
    expect(await versionsOf(orgId)).toBe(2);
    expect(await statusOf(id)).toBe('accepted');
    // And again afterwards.
    expect(await acceptOrgConfigProposal(orgId, id, ACTOR)).toEqual({ kind: 'not-pending', status: 'accepted' });
    expect(await versionsOf(orgId)).toBe(2);
  });
});
