import { createHash } from 'node:crypto';
import { getTableName, type SQL } from 'drizzle-orm';
import { PgDialect } from 'drizzle-orm/pg-core';
import { afterEach, describe, expect, it, vi } from 'vitest';
import { db } from '@/lib/db';
import { SINGLE_ORG_ID } from '@/lib/db/schema';
import { reapplyAccess } from './reapply-access';
import type { ExportedEvent } from './reapply-deletions';

const ORG = '11111111-1111-4111-8111-111111111111';
const USER = '22222222-2222-4222-8222-222222222222';
const LINK = '33333333-3333-4333-8333-333333333333';
const OTHER_LINK = '44444444-4444-4444-8444-444444444444';
const at = new Date('2026-11-01T12:00:00Z');
const event = (action: string, orgId = SINGLE_ORG_ID, metadata: Record<string, unknown> | null = null): ExportedEvent => ({
  action, orgId, target: 'u@example.test', actorEmail: 'admin@example.test', createdAt: at, metadata,
});

// Capture real Drizzle predicates at the transaction boundary, without a database.
function transaction(missingOrg = false, state: { disabledAt?: Date | null; removedAt?: Date | null; missingToken?: boolean; missingProfile?: boolean } = {}) {
  const writes: { table: string; values: Record<string, unknown>; sql: string; params: unknown[] }[] = [];
  const inserts: { table: string; values: Record<string, unknown> }[] = [];
  let table = '';
  let values: Record<string, unknown> = {};
  let removedAt = state.removedAt ?? null;
  let disabledAt = state.disabledAt ?? null;
  const builder = {
    set: (v: Record<string, unknown>) => { values = v; return builder; },
    where: async (predicate: SQL) => {
      const query = new PgDialect().sqlToQuery(predicate);
      writes.push({ table, values, ...query });
      if (table === 'profiles') {
        if ('removedAt' in values) removedAt = values.removedAt as Date | null;
        if ('disabledAt' in values) disabledAt = values.disabledAt as Date | null;
      }
    },
  };
  const select = {
    from: (t: Parameters<typeof getTableName>[0]) => { table = getTableName(t); return select; },
    innerJoin: () => select,
    where: () => select,
    limit: async () => (table === 'organizations' && missingOrg) || (table === 'api_tokens' && state.missingToken) || (table === 'profiles' && state.missingProfile) ? [] : [{ id: USER, email: 'u@example.test', deletedAt: null, disabledAt, removedAt }],
    then: (resolve: (rows: { id: string }[]) => unknown) => Promise.resolve([{ id: LINK }, { id: OTHER_LINK }]).then(resolve),
  };
  const tx = {
    execute: vi.fn(async () => []),
    select: () => select,
    update: (t: Parameters<typeof getTableName>[0]) => { table = getTableName(t); values = {}; return builder; },
    delete: (t: Parameters<typeof getTableName>[0]) => { table = getTableName(t); values = {}; return builder; },
    insert: (t: Parameters<typeof getTableName>[0]) => ({ values: (v: Record<string, unknown>) => ({
      then: (resolve: (rows: unknown[]) => unknown) => { inserts.push({ table: getTableName(t), values: v }); return Promise.resolve([]).then(resolve); },
      onConflictDoUpdate: async () => { writes.push({ table: getTableName(t), values: v, sql: '', params: [] }); },
    }) }),
  };
  vi.spyOn(db, 'transaction').mockImplementation((async (fn: (tx: unknown) => unknown) => fn(tx)) as never);
  return { writes, inserts, tx };
}

afterEach(() => vi.restoreAllMocks());

describe('reapplyAccess', () => {
  it('does not open a transaction in dry run', async () => {
    const spy = vi.spyOn(db, 'transaction');
    await expect(reapplyAccess(event('user.disable'), false)).resolves.toMatch(/would re-apply/);
    expect(spy).not.toHaveBeenCalled();
  });

  it('skips an org absent from the restored database', async () => {
    const { writes } = transaction(true);
    await expect(reapplyAccess(event('user.remove', ORG), true)).resolves.toMatch(/no such org/);
    expect(writes).toEqual([]);
  });

  it('finishes in the last exported state on repeated replay, without reviving credentials', async () => {
    const { writes } = transaction();
    for (let run = 0; run < 2; run++) {
      await reapplyAccess(event('user.disable'), true);
      await reapplyAccess(event('user.enable'), true);
      await reapplyAccess(event('user.remove'), true);
      await reapplyAccess(event('user.add_accept', SINGLE_ORG_ID, { role: 'admin' }), true);
      await reapplyAccess(event('user.role_change', SINGLE_ORG_ID, { to: 'member' }), true);
      const profiles = writes.filter((w) => w.table === 'profiles');
      expect(profiles.slice(-2).map((w) => w.values)).toEqual([{ role: 'admin', disabledAt: null, removedAt: null }, { role: 'member' }]);
      expect(writes.filter((w) => w.table === 'api_tokens').every((w) => w.values.revokedAt === at)).toBe(true);
    }
  });

  it('restores an accepted tenant membership at the exported role, not a global role', async () => {
    const { writes } = transaction();
    await reapplyAccess(event('user.add_accept', ORG, { role: 'member' }), true);
    expect(writes.find((w) => w.table === 'org_memberships')?.values).toEqual({ orgId: ORG, profileId: USER, role: 'member', createdAt: at });
    expect(writes.find((w) => w.table === 'org_invites')?.values).toEqual({ status: 'accepted', acceptedAt: at });
    expect(writes.some((w) => w.table === 'profiles')).toBe(false);
  });

  it('disables the account and revokes live tokens and share links across orgs', async () => {
    const { writes, tx } = transaction();
    await reapplyAccess(event('user.disable'), true);
    expect(writes.map((w) => [w.table, w.values])).toEqual([['api_tokens', { revokedAt: at }], ['share_links', { isActive: false }], ['profiles', { disabledAt: at }]]);
    expect(writes[1]).toMatchObject({ sql: '"app"."share_links"."created_by" = $1', params: [USER] });
    expect(writes[0].sql).toContain('revoked_at');
    expect(writes[0].sql).toContain('is null');
    expect(writes[0].sql).not.toContain('org_id');
    expect(writes[0].params).toEqual([USER]);
    expect(tx.execute).toHaveBeenCalledTimes(2);
  });

  it('preserves a previous disable when replaying a removal', async () => {
    const earlier = new Date('2026-10-01T00:00:00Z');
    const { writes } = transaction(false, { disabledAt: earlier });
    await reapplyAccess(event('user.remove'), true);
    expect(writes.find((w) => w.table === 'profiles')?.values).toEqual({ role: 'member', disabledAt: earlier, removedAt: at });
  });

  it('removes deployment membership everywhere and marks the profile removed', async () => {
    const { writes } = transaction();
    await reapplyAccess(event('user.remove'), true);
    expect(writes.find((w) => w.table === 'profiles')?.values).toEqual({ role: 'member', disabledAt: at, removedAt: at });
    expect(writes.find((w) => w.table === 'org_memberships')?.sql).not.toContain('org_id');
    // Bounded like the invite updates: a membership created after the removal (e.g. a new org) is kept.
    expect(writes.find((w) => w.table === 'org_memberships')?.sql).toContain('created_at');
    expect(writes.find((w) => w.table === 'org_invites')?.values).toEqual({ status: 'revoked' });
    expect(writes.find((w) => w.table === 'share_links')).toMatchObject({ values: { isActive: false }, sql: '"app"."share_links"."created_by" = $1', params: [USER] });
  });

  it('does not let tenant acceptance or role changes re-grant a deployment-removed account', async () => {
    const { writes } = transaction(false, { removedAt: at, disabledAt: at });
    await expect(reapplyAccess(event('user.role_change', SINGLE_ORG_ID, { to: 'owner' }), true)).resolves.toMatch(/account removed/);
    await expect(reapplyAccess(event('user.enable'), true)).resolves.toMatch(/account removed/);
    const tenant = transaction(false, { removedAt: at, disabledAt: at });
    await expect(reapplyAccess(event('user.add_accept', ORG, { role: 'owner' }), true)).resolves.toMatch(/account removed/);
    expect(tenant.writes).toEqual([]);
    expect(writes).toEqual([]);
  });

  it('does not re-add a disabled profile on invite acceptance', async () => {
    const { writes } = transaction(false, { disabledAt: at });
    await expect(reapplyAccess(event('user.add_accept', ORG, { role: 'owner' }), true)).resolves.toMatch(/account disabled/);
    expect(writes).toEqual([]);
  });

  it('re-adds a membership accepted before a later disable that the restored row already holds', async () => {
    const { writes } = transaction(false, { disabledAt: new Date(at.getTime() + 1000) });
    await expect(reapplyAccess(event('user.add_accept', ORG, { role: 'member' }), true)).resolves.toMatch(/re-applied/);
    expect(writes.some((w) => w.table === 'org_memberships')).toBe(true);
  });

  it('revokes a pending invite on removal even when the account is absent from the backup', async () => {
    const { writes, inserts } = transaction(false, { missingProfile: true });
    await expect(reapplyAccess(event('user.remove', ORG), true)).resolves.toMatch(/^re-applied user\.remove: no such account .*revoked its pending invites/);
    expect(inserts.map((i) => [i.table, i.values.action])).toEqual([['audit_events', 'access.reapply']]);
    expect(writes).toHaveLength(1);
    expect(writes[0].table).toBe('org_invites');
    expect(writes[0].values).toEqual({ status: 'revoked' });
    expect(writes[0].params).toContain(ORG);
  });

  it('keeps a tenant removal local, without disabling the account', async () => {
    const { writes } = transaction();
    await reapplyAccess(event('user.remove', ORG), true);
    expect(writes.some((w) => w.table === 'profiles')).toBe(false);
    for (const table of ['api_tokens', 'share_links', 'org_memberships', 'org_invites']) {
      const write = writes.find((w) => w.table === table)!;
      expect(write.sql).toContain('org_id');
      expect(write.params).toContain(ORG);
    }
  });

  it('enables without un-revoking any token', async () => {
    const { writes } = transaction();
    await reapplyAccess(event('user.enable'), true);
    expect(writes.map((w) => [w.table, w.values])).toEqual([['profiles', { disabledAt: null }]]);
  });

  it('re-applies the exported role to only the named org', async () => {
    const { writes } = transaction();
    await reapplyAccess(event('user.role_change', ORG, { to: 'member' }), true);
    expect(writes).toHaveLength(1);
    expect(writes[0].table).toBe('org_memberships');
    expect(writes[0].values).toEqual({ role: 'member' });
    expect(writes[0].params).toEqual([ORG, USER]);
  });

  it('reports a token missing from the restored database', async () => {
    const { writes } = transaction(false, { missingToken: true });
    await expect(reapplyAccess({ ...event('api_token.revoke', ORG), target: USER }, true)).resolves.toMatch(/token not in the restored database/);
    expect(writes).toEqual([]);
  });

  it('revokes only the named live token in its exported org', async () => {
    const { writes } = transaction();
    await reapplyAccess({ ...event('api_token.revoke', ORG), target: USER }, true);
    expect(writes).toHaveLength(1);
    expect(writes[0].params).toEqual([USER, ORG]);
    expect(writes[0].sql).toContain('is null');
    expect(writes[0].values).toEqual({ revokedAt: at });
  });

  it('reports a share link absent from the restored session', async () => {
    const { writes } = transaction();
    await expect(reapplyAccess({ ...event('share_link.revoke', ORG, { linkDigest: 'abcdef012345' }), target: USER }, true)).resolves.toMatch(/link not in the restored database/);
    expect(writes).toEqual([]);
  });

  it('matches a share digest within its session, leaving other links alone', async () => {
    const { writes } = transaction();
    await reapplyAccess({ ...event('share_link.revoke', ORG, { linkDigest: createHash('sha256').update(LINK).digest('hex').slice(0, 12) }), target: USER }, true);
    expect(writes).toHaveLength(1);
    expect(writes[0].table).toBe('share_links');
    expect(writes[0].values).toEqual({ isActive: false });
    expect(writes[0].params).toEqual([LINK, USER]);
  });
});
