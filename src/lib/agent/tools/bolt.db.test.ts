import { afterAll, afterEach, beforeEach, describe, expect, it, vi } from 'vitest';

/**
 * Bolt's stored connection (orgBoltStateStore) against a real, migrated
 * Postgres: the compare-and-swap on updated_at under the org's advisory lock,
 * the encrypted row under the reserved name, and orgs kept apart. The unit
 * tests (bolt.test.ts) use an in-memory store, so only this runs the SQL. Runs
 * only with BOLT_OAUTH_DB_TESTS=1 and a database (DATABASE_URL or DATABASE_*).
 */
describe.runIf(process.env.BOLT_OAUTH_DB_TESTS === '1')("Bolt's stored connection against Postgres", async () => {
  const { db } = await import('@/lib/db');
  const { and, eq, inArray } = await import('drizzle-orm');
  const { auditEvents, orgSecrets, organizations } = await import('@/lib/db/schema');
  const { listOrgSecretNames, setInternalOrgSecret } = await import('@/lib/org-config/secrets');
  const { boltSecretName, orgBoltStateStore } = await import('./bolt');
  type BoltState = Awaited<ReturnType<ReturnType<typeof orgBoltStateStore>['load']>>;

  const ACTOR = `bolt-db-${crypto.randomUUID()}@example.test`;
  const createdOrgs: string[] = [];

  beforeEach(() => {
    vi.stubEnv('ENCRYPTION_SECRET', 'bolt-db-test-secret-------------');
    vi.stubEnv('ORG_DATA_KEYS', 'on');
  });
  afterEach(() => vi.unstubAllEnvs());

  afterAll(async () => {
    if (!createdOrgs.length) return;
    await db.delete(orgSecrets).where(inArray(orgSecrets.orgId, createdOrgs));
    await db.delete(auditEvents).where(inArray(auditEvents.orgId, createdOrgs));
    await db.delete(organizations).where(inArray(organizations.id, createdOrgs));
  });

  async function newOrg(): Promise<string> {
    const [o] = await db.insert(organizations).values({ slug: `bolt-db-${crypto.randomUUID()}`, name: 'Bolt connection test' }).returning({ id: organizations.id });
    createdOrgs.push(o.id);
    return o.id;
  }
  const rowOf = async (orgId: string) => (await db.select().from(orgSecrets).where(and(eq(orgSecrets.orgId, orgId), eq(orgSecrets.name, boltSecretName(orgId)))))[0];

  it('stores the connection encrypted under the reserved name, hidden from the secrets list, and clears it', async () => {
    const orgId = await newOrg();
    const store = orgBoltStateStore(orgId, ACTOR);
    expect(await store.load()).toEqual({});

    const tokens = { access_token: 'at-secret', token_type: 'Bearer', refresh_token: 'rt-secret' };
    await store.update((s) => ({ ...s, tokens, connectedBy: ACTOR }));
    expect(await store.load()).toEqual({ tokens, connectedBy: ACTOR });

    const row = await rowOf(orgId);
    expect(row.updatedBy).toBe(ACTOR);
    expect(Buffer.from(row.ciphertext).toString('utf8')).not.toContain('rt-secret');
    expect((await listOrgSecretNames(orgId)).map((r) => r.name)).not.toContain(boltSecretName(orgId));

    await store.clear();
    expect(await store.load()).toEqual({});
  });

  it('retries a write on the latest state when another write landed after it read, so neither is lost', async () => {
    const orgId = await newOrg();
    const store = orgBoltStateStore(orgId, ACTOR);
    const other = orgBoltStateStore(orgId, 'other-admin@example.test');
    await store.update(() => ({ connectedBy: 'first' }));
    const before = (await rowOf(orgId)).updatedAt;

    // The other write commits after this one read the state and before its transaction starts.
    const realTransaction = db.transaction.bind(db);
    const transaction = vi.spyOn(db, 'transaction').mockImplementationOnce((async (fn: Parameters<typeof db.transaction>[0]) => {
      await other.update((s) => ({ ...s, connectedAt: 'other' }));
      return realTransaction(fn);
    }) as typeof db.transaction);
    const seen: BoltState[] = [];
    try {
      await store.update((s) => {
        seen.push(s);
        return { ...s, redirectUri: 'mine' };
      });
    } finally {
      transaction.mockRestore();
    }

    expect(seen).toEqual([{ connectedBy: 'first' }, { connectedBy: 'first', connectedAt: 'other' }]);
    expect(await store.load()).toEqual({ connectedBy: 'first', connectedAt: 'other', redirectUri: 'mine' });
    expect((await rowOf(orgId)).updatedAt.getTime()).toBeGreaterThan(before.getTime());
  });

  it('keeps orgs apart: one org\'s store never reads or writes another\'s connection', async () => {
    const [a, b] = [await newOrg(), await newOrg()];
    await orgBoltStateStore(a, ACTOR).update(() => ({ connectedBy: 'a-admin' }));
    expect(await orgBoltStateStore(b, ACTOR).load()).toEqual({});
    await orgBoltStateStore(b, ACTOR).update(() => ({ connectedBy: 'b-admin' }));
    expect((await orgBoltStateStore(a, ACTOR).load()).connectedBy).toBe('a-admin');
    expect((await rowOf(a)).orgId).toBe(a);
    expect((await rowOf(b)).orgId).toBe(b);
  });

  it('writes only reserved names through the internal setter', async () => {
    const orgId = await newOrg();
    await expect(setInternalOrgSecret(orgId, `PLAIN_${crypto.randomUUID().slice(0, 8)}`, 'v', ACTOR)).rejects.toThrow('Not a reserved secret name');
  });
});
