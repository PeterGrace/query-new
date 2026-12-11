import { describe, expect, it, vi } from 'vitest';
import { SINGLE_ORG_ID } from '@/lib/db/schema';

vi.mock('@/lib/db', () => ({ db: { transaction: vi.fn() }, getLockPool: () => ({}) }));
vi.mock('@/lib/org-config/current', () => ({ invalidateOrgConfigCache: vi.fn() }));

const { db } = await import('@/lib/db');
const { isOrgDeletionPurgePaused, ORG_DELETION_RETENTION_DAYS, ORG_PURGE_BATCH_SIZE, OrgDeletionError, purgeAfter, purgeDeletedOrg, purgeOrder, purgeOrgTable, requestOrgDeletion } = await import('./deletion');

describe('purgeOrder', () => {
  it('deletes a table before every table it references', () => {
    const order = purgeOrder(
      ['sessions', 'runs', 'claude_calls', 'workflows', 'labels'],
      [
        { child: 'runs', parent: 'sessions' },
        { child: 'claude_calls', parent: 'runs' },
        { child: 'sessions', parent: 'workflows' },
        // Outside the org tables: ignored.
        { child: 'messages', parent: 'sessions' },
        { child: 'sessions', parent: 'profiles' },
        { child: 'sessions', parent: 'sessions' },
      ],
    );
    expect(order).toHaveLength(5);
    const before = (a: string, b: string) => expect(order.indexOf(a)).toBeLessThan(order.indexOf(b));
    before('claude_calls', 'runs');
    before('runs', 'sessions');
    before('sessions', 'workflows');
  });

  it('keeps every table of a reference cycle, in name order', () => {
    expect(purgeOrder(['b', 'a', 'c'], [{ child: 'a', parent: 'b' }, { child: 'b', parent: 'a' }, { child: 'c', parent: 'a' }])).toEqual(['c', 'a', 'b']);
  });
});

describe('purgeOrgTable', () => {
  const timeout = () => Object.assign(new Error('Failed query'), { cause: Object.assign(new Error('canceling statement due to statement timeout'), { code: '57014' }) });

  it('deletes batch after batch until one comes back short', async () => {
    const sizes: number[] = [];
    const left = { n: ORG_PURGE_BATCH_SIZE * 2 + 5 };
    const deleted: number[] = [];
    await purgeOrgTable('sessions', 'org-a', (n) => deleted.push(n), async (_t, _o, limit) => {
      sizes.push(limit);
      const n = Math.min(limit, left.n);
      left.n -= n;
      return n;
    });
    expect(deleted).toEqual([ORG_PURGE_BATCH_SIZE, ORG_PURGE_BATCH_SIZE, 5]);
    expect(sizes).toEqual([ORG_PURGE_BATCH_SIZE, ORG_PURGE_BATCH_SIZE, ORG_PURGE_BATCH_SIZE]);
  });

  it('halves a batch that hits the statement timeout, and keeps the smaller size', async () => {
    vi.spyOn(console, 'warn').mockImplementation(() => {});
    const sizes: number[] = [];
    const left = { n: 60 };
    await purgeOrgTable('sessions', 'org-a', () => {}, async (_t, _o, limit) => {
      sizes.push(limit);
      if (limit > 25) throw timeout();
      const n = Math.min(limit, left.n);
      left.n -= n;
      return n;
    });
    expect(sizes).toEqual([100, 50, 25, 25, 25]);
    expect(left.n).toBe(0);
  });

  it('gives up on a single row that still times out, and on any other error at once', async () => {
    vi.spyOn(console, 'warn').mockImplementation(() => {});
    const sizes: number[] = [];
    await expect(purgeOrgTable('sessions', 'org-a', () => {}, async (_t, _o, limit) => {
      sizes.push(limit);
      throw timeout();
    })).rejects.toThrow('Failed query');
    expect(sizes.at(-1)).toBe(1);
    const other = vi.fn(async () => {
      throw new Error('permission denied');
    });
    await expect(purgeOrgTable('sessions', 'org-a', () => {}, other)).rejects.toThrow('permission denied');
    expect(other).toHaveBeenCalledOnce();
  });
});

describe('isOrgDeletionPurgePaused', () => {
  it('pauses on any non-blank value, so a typo pauses rather than purges', () => {
    for (const v of ['paused', 'PAUSED', 'Paused', ' paused ', 'paused\n', 'true', '1', 'pasued']) {
      expect(isOrgDeletionPurgePaused({ ORG_DELETION_PURGE: v }), JSON.stringify(v)).toBe(true);
    }
  });

  it('runs the purge when unset or blank', () => {
    for (const v of [undefined, '', '  ', '\n']) {
      expect(isOrgDeletionPurgePaused({ ORG_DELETION_PURGE: v }), JSON.stringify(v)).toBe(false);
    }
    expect(isOrgDeletionPurgePaused({})).toBe(false);
  });
});

describe('purgeAfter', () => {
  it(`is ${ORG_DELETION_RETENTION_DAYS} days after the deletion`, () => {
    expect(ORG_DELETION_RETENTION_DAYS).toBe(30);
    expect(purgeAfter(new Date('2026-11-01T10:00:00Z')).toISOString()).toBe('2026-12-01T10:00:00.000Z');
  });
});

describe("the deployment's own org", () => {
  it("can't be deleted, refused before any database work", async () => {
    const attempt = requestOrgDeletion({ orgId: SINGLE_ORG_ID, actorEmail: 'owner@acme.com', confirmSlug: 'default' });
    await expect(attempt).rejects.toBeInstanceOf(OrgDeletionError);
    await expect(attempt).rejects.toMatchObject({ status: 400 });
    expect(db.transaction).not.toHaveBeenCalled();
  });

  it("can't be purged", async () => {
    await expect(purgeDeletedOrg(SINGLE_ORG_ID, new Date())).rejects.toThrow('refusing to purge the deployment org');
  });
});
