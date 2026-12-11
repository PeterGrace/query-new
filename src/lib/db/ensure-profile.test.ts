import { beforeEach, describe, expect, it, vi } from 'vitest';

/** ensureProfile must key profiles on the normalised email, whatever case the caller passed. */

const whereEmails: unknown[] = [];
const inserted: Record<string, unknown>[] = [];
let existingRows: { id: string; email: string }[] = [];
let insertReturns: { id: string; email: string }[] = [];

vi.mock('drizzle-orm', async (importOriginal) => ({
  ...(await importOriginal<typeof import('drizzle-orm')>()),
  eq: (_col: unknown, value: unknown) => ({ eqValue: value }),
}));

vi.mock('@/lib/db', () => ({
  db: {
    select: () => ({
      from: () => ({
        where: (cond: { eqValue: unknown }) => {
          whereEmails.push(cond.eqValue);
          return { limit: async () => existingRows };
        },
      }),
    }),
    insert: () => ({
      values: (row: Record<string, unknown>) => {
        inserted.push(row);
        return { onConflictDoNothing: () => ({ returning: async () => insertReturns }) };
      },
    }),
  },
}));

const { ensureProfile } = await import('./ensure-profile');

beforeEach(() => {
  whereEmails.length = 0;
  inserted.length = 0;
  existingRows = [];
  insertReturns = [];
});

describe('ensureProfile', () => {
  it('looks up and inserts the lowercased email', async () => {
    insertReturns = [{ id: 'p1', email: 'bob@x.com' }];
    expect(await ensureProfile({ email: 'Bob@X.com' })).toEqual({ id: 'p1', email: 'bob@x.com' });
    expect(whereEmails).toEqual(['bob@x.com']);
    expect(inserted).toEqual([{ email: 'bob@x.com' }]);
  });

  it('returns an existing profile without inserting', async () => {
    existingRows = [{ id: 'p1', email: 'bob@x.com' }];
    expect(await ensureProfile({ email: ' BOB@x.com ' })).toEqual({ id: 'p1', email: 'bob@x.com' });
    expect(whereEmails).toEqual(['bob@x.com']);
    expect(inserted).toEqual([]);
  });

  it('re-selects the lowercased email when the insert loses a race', async () => {
    await ensureProfile({ email: 'Bob@X.com' });
    expect(whereEmails).toEqual(['bob@x.com', 'bob@x.com']);
  });
});
