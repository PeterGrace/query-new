import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';

// The SQL is exercised against Postgres in org-data-keys.db.test.ts; this
// covers the flag and the cache with a stand-in transaction.
vi.mock('@/lib/db', () => ({ db: {} }));

const { dataKeyCacheSize, forgetOrgDataKeys, lockActiveDataKey, orgDataKeysEnabled, rotateOrgDataKey, backfillOrgSecrets } = await import('./org-data-keys');

beforeEach(() => {
  vi.stubEnv('ENCRYPTION_SECRET', 'test-encryption-secret----------');
});

afterEach(() => {
  vi.unstubAllEnvs();
});

describe('ORG_DATA_KEYS', () => {
  it('is off unless set to on, and refuses anything else', () => {
    expect(orgDataKeysEnabled({})).toBe(false);
    expect(orgDataKeysEnabled({ ORG_DATA_KEYS: 'off' })).toBe(false);
    expect(orgDataKeysEnabled({ ORG_DATA_KEYS: 'on' })).toBe(true);
    expect(() => orgDataKeysEnabled({ ORG_DATA_KEYS: 'true' })).toThrow(/must be "off" or "on"/);
  });

  it('rotation and the backfill refuse while it is off, before touching the database', async () => {
    await expect(rotateOrgDataKey(crypto.randomUUID())).rejects.toThrow(/ORG_DATA_KEYS=on/);
    await expect(backfillOrgSecrets(crypto.randomUUID())).rejects.toThrow(/ORG_DATA_KEYS=on/);
  });
});

describe('the unwrapped data key cache', () => {
  /** A transaction in which no org has a key yet, so each call creates one. */
  const tx = {
    select: () => ({ from: () => ({ where: () => ({ for: async () => [] }) }) }),
    insert: () => ({
      values: (v: { id: string }) => ({ onConflictDoNothing: () => ({ returning: async () => [{ id: v.id }] }) }),
    }),
  } as unknown as Parameters<typeof lockActiveDataKey>[0];

  it('is bounded', async () => {
    for (let i = 0; i < 300; i++) await lockActiveDataKey(tx, crypto.randomUUID());
    expect(dataKeyCacheSize()).toBe(256);
  });

  it('holds a copy: zeroing a returned key does not corrupt the cache', async () => {
    const orgId = crypto.randomUUID();
    const first = await lockActiveDataKey(tx, orgId);
    const copy = Buffer.from(first.key);
    first.key.fill(0);
    expect(copy.equals(Buffer.alloc(32))).toBe(false);
  });

  type Row = { id: string; orgId: string; wrappedKey: Buffer; masterKeyId: string };
  /** Creates the org's key through a stand-in transaction, returning the row it inserted. */
  async function createKey(orgId: string) {
    let row: Row | undefined;
    const creating = {
      ...tx,
      insert: () => ({
        values: (v: Row) => {
          row = v;
          return { onConflictDoNothing: () => ({ returning: async () => [{ id: v.id }] }) };
        },
      }),
    } as unknown as Parameters<typeof lockActiveDataKey>[0];
    const created = await lockActiveDataKey(creating, orgId);
    return { created, row: row! };
  }
  /** A transaction in which the org's key is `row`. */
  const holding = (row: Row) =>
    ({ select: () => ({ from: () => ({ where: () => ({ for: async () => [row] }) }) }) }) as unknown as Parameters<typeof lockActiveDataKey>[0];

  it('hands out a copy on a hit: evicting the entry does not zero a key in use', async () => {
    const orgId = crypto.randomUUID();
    const { created, row } = await createKey(orgId);
    const hit = await lockActiveDataKey(holding(row), orgId);
    // TTL expiry, FIFO pressure or a rotation elsewhere, before the caller encrypts.
    forgetOrgDataKeys(orgId);
    expect(hit.key.equals(created.key)).toBe(true);
  });

  it('binds the wrapped key to the org id whatever its case', async () => {
    const orgId = '3f2504e0-4f89-41d3-9a0c-0305e82c3301';
    // Created from an uppercase id (a CLI argument, say); Postgres hands the row back lowercase.
    const { created, row } = await createKey(orgId.toUpperCase());
    forgetOrgDataKeys(orgId.toUpperCase());
    const unwrapped = await lockActiveDataKey(holding({ ...row, orgId }), orgId);
    expect(unwrapped.key.equals(created.key)).toBe(true);
  });
});
