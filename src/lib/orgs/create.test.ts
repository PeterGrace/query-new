import { PgDialect } from 'drizzle-orm/pg-core';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { auditEvents, organizations, orgMemberships, profiles } from '@/lib/db/schema';

// Creating an org, against a fake database that records every statement, like
// src/lib/roles/org-members.test.ts: which statements are issued and the rules, not Postgres.

type Query = Parameters<PgDialect['sqlToQuery']>[0];
interface Step {
  kind: 'execute' | 'update' | 'insert';
  table?: unknown;
  values?: unknown;
  sql?: string;
  params?: unknown[];
}

const dialect = new PgDialect();
const NEW_ORG = '00000000-0000-0000-0000-0000000000c3';
const USER = { id: 'p-1', email: ' Me@Acme.com ' };
let selects: unknown[][] = [];
let steps: Step[] = [];
let transactions = 0;
let failInsert: unknown = null;
const invalidate = vi.fn();

const tx = {
  execute: async (query: Query) => {
    steps.push({ kind: 'execute', ...dialect.sqlToQuery(query) });
  },
  select: () => ({
    from: () => ({
      where: async (cond: Query) => {
        steps.push({ kind: 'execute', ...dialect.sqlToQuery(cond) });
        return selects.shift() ?? [];
      },
    }),
  }),
  update: (table: unknown) => ({
    set: (values: unknown) => ({
      where: async (cond: Query) => {
        steps.push({ kind: 'update', table, values, ...dialect.sqlToQuery(cond) });
      },
    }),
  }),
  insert: (table: unknown) => ({
    values: (values: unknown) => {
      if (table === organizations && failInsert) throw failInsert;
      steps.push({ kind: 'insert', table, values });
      const row = { id: NEW_ORG, ...(values as { slug: string; name: string }) };
      return { returning: async () => [{ id: row.id, slug: row.slug, name: row.name }], then: (ok: (v: unknown) => unknown) => ok(undefined) };
    },
  }),
};

vi.mock('@/lib/db', () => ({
  db: {
    transaction: async (fn: (t: typeof tx) => Promise<unknown>) => {
      transactions++;
      return fn(tx);
    },
  },
}));
vi.mock('@/lib/db/pg-notify', () => ({ PROFILE_ACCESS_CHANNEL: 'profile_access' }));
vi.mock('@/lib/admin', () => ({ invalidateProfileAccessCache: () => invalidate() }));

const { createOrg, MAX_ORGS_CREATED_PER_USER, OrgSlugTakenError, RESERVED_SLUGS } = await import('./create');
const { slugifyOrgName } = await import('./slug');

const of = (table: unknown, kind: Step['kind']) => steps.filter((s) => s.table === table && s.kind === kind);

beforeEach(() => {
  vi.stubEnv('MULTI_TENANT', 'true');
  selects = [[{ created: 0 }]];
  steps = [];
  transactions = 0;
  failInsert = null;
  invalidate.mockClear();
});

afterEach(() => {
  vi.unstubAllEnvs();
});

describe('slugifyOrgName', () => {
  it('lowercases, dashes everything else, collapses and trims dashes, caps at 63', () => {
    expect(slugifyOrgName('  Acme  Corp, Inc. ')).toBe('acme-corp-inc');
    expect(slugifyOrgName('--Data & Analytics--')).toBe('data-analytics');
    expect(slugifyOrgName('Café 42')).toBe('caf-42');
    expect(slugifyOrgName('日本')).toBe('');
    const long = slugifyOrgName('a'.repeat(62) + ' b');
    expect(long).toBe('a'.repeat(62));
  });
});

describe('createOrg', () => {
  it('refuses unless multi-tenant, writing nothing', async () => {
    vi.stubEnv('MULTI_TENANT', '');
    await expect(createOrg(USER, { name: 'Acme' })).rejects.toMatchObject({ status: 404 });
    expect(transactions).toBe(0);
  });

  it('creates the org, its owner, the active org, the audit row and the notify, in one transaction', async () => {
    const org = await createOrg(USER, { name: '  Acme Corp ' });
    expect(org).toEqual({ id: NEW_ORG, slug: 'acme-corp', name: 'Acme Corp' });
    expect(transactions).toBe(1);
    expect(steps[0].sql).toContain('pg_advisory_xact_lock');
    expect(steps[1]).toMatchObject({ sql: '"app"."organizations"."created_by" = $1', params: ['p-1'] });
    expect(of(organizations, 'insert')[0].values).toEqual({ slug: 'acme-corp', name: 'Acme Corp', status: 'active', createdBy: 'p-1' });
    expect(of(orgMemberships, 'insert')[0].values).toEqual({ orgId: NEW_ORG, profileId: 'p-1', role: 'owner' });
    const [active] = of(profiles, 'update');
    expect(active).toMatchObject({ values: { activeOrgId: NEW_ORG }, params: ['p-1'] });
    expect(of(auditEvents, 'insert')[0].values).toEqual({
      orgId: NEW_ORG,
      actorEmail: 'me@acme.com',
      action: 'org.create',
      target: 'acme-corp',
      metadata: { name: 'Acme Corp' },
    });
    expect(steps.at(-1)?.sql).toContain('pg_notify');
    expect(invalidate).toHaveBeenCalledOnce();
  });

  it('uses a given slug, trimmed and lowercased', async () => {
    expect(await createOrg(USER, { name: 'Acme', slug: ' Acme-EU ' })).toMatchObject({ slug: 'acme-eu' });
  });

  it('refuses a bad name or slug before the transaction', async () => {
    for (const input of [
      { name: '   ' },
      { name: 'x'.repeat(81) },
      { name: '日本' },
      { name: 'Acme', slug: '-acme' },
      { name: 'Acme', slug: 'ac_me' },
      { name: 'Acme', slug: 'a'.repeat(64) },
    ]) {
      await expect(createOrg(USER, input)).rejects.toMatchObject({ status: 400 });
    }
    expect(transactions).toBe(0);
  });

  it('refuses reserved slugs, given or derived from the name', async () => {
    expect(RESERVED_SLUGS.has('admin')).toBe(true);
    await expect(createOrg(USER, { name: 'Acme', slug: 'admin' })).rejects.toMatchObject({ status: 400, message: '"admin" is reserved. Choose another URL.' });
    await expect(createOrg(USER, { name: 'Settings' })).rejects.toMatchObject({ status: 400 });
    expect(transactions).toBe(0);
  });

  it("refuses a declared demo org's slug, only while it is declared", async () => {
    vi.stubEnv('DEMO_ORG_PACKS', 'acme');
    await expect(createOrg(USER, { name: 'Acme Freight' })).rejects.toMatchObject({ status: 400, message: '"acme-freight" is reserved. Choose another URL.' });
    expect(transactions).toBe(0);
    vi.stubEnv('DEMO_ORG_PACKS', '');
    expect(await createOrg(USER, { name: 'Acme Freight' })).toMatchObject({ slug: 'acme-freight' });
  });

  it('refuses past the per-user limit, counted under the lock', async () => {
    selects = [[{ created: MAX_ORGS_CREATED_PER_USER }]];
    await expect(createOrg(USER, { name: 'Acme' })).rejects.toMatchObject({ status: 429 });
    expect(of(organizations, 'insert')).toEqual([]);
    expect(invalidate).not.toHaveBeenCalled();
  });

  it('maps a slug clash (also as the cause of a wrapped error) to a typed 409', async () => {
    failInsert = Object.assign(new Error('duplicate'), { code: '23505', constraint: 'organizations_slug_key' });
    await expect(createOrg(USER, { name: 'Acme' })).rejects.toBeInstanceOf(OrgSlugTakenError);
    selects = [[{ created: 0 }]];
    failInsert = Object.assign(new Error('Failed query'), { cause: { code: '23505', constraint: 'organizations_slug_key' } });
    await expect(createOrg(USER, { name: 'Acme' })).rejects.toMatchObject({ status: 409, message: 'That URL is taken' });
    expect(invalidate).not.toHaveBeenCalled();
  });

  it('passes other errors through', async () => {
    failInsert = Object.assign(new Error('other unique'), { code: '23505', constraint: 'something_else' });
    await expect(createOrg(USER, { name: 'Acme' })).rejects.toThrow('other unique');
  });
});
