import { PGlite } from '@electric-sql/pglite';
import { drizzle } from 'drizzle-orm/pglite';
import { eq } from 'drizzle-orm';
import { afterAll, beforeAll, beforeEach, describe, expect, it, vi } from 'vitest';
import { auditEvents, organizations, orgMemberships, profiles } from '@/lib/db/schema';
import type { DemoPack } from './demo-packs';

// Real FK deletion and bootstrap queries, offline. Only external pack/config/secret
// boundaries and session locks are stand-ins; the opt-in DB suite covers their storage.
const state = vi.hoisted(() => ({
  db: null as unknown,
  demo: null as unknown as DemoPack,
  config: vi.fn(async () => 'configured'),
  resolve: vi.fn(async () => null as string | null),
  set: vi.fn(async () => {}),
}));
vi.mock('@/lib/db', () => ({ db: new Proxy({}, { get: (_t, key) => Reflect.get(state.db as object, key) }), getLockPool: () => ({}) }));
vi.mock('@/lib/admin', () => ({ invalidateProfileAccessCache: vi.fn() }));
vi.mock('@/lib/db/pg-notify', () => ({ PROFILE_ACCESS_CHANNEL: 'profile_access' }));
vi.mock('@/lib/roles/bootstrap', () => ({ ROLE_LOCK_KEY: 'roles' }));
vi.mock('@/lib/scheduler/advisory-lock', () => ({ withAdvisoryLock: async (_pool: unknown, _name: string, fn: () => Promise<unknown>) => ({ acquired: true, result: await fn() }) }));
vi.mock('@/lib/org-config/bootstrap', () => ({ PACK_ACTOR: 'bootstrap:pack', syncOrgConfigFromPack: state.config }));
vi.mock('@/lib/org-config/secrets', () => ({
  OrgSecretError: class extends Error {},
  OrgSecretExistsError: class extends Error {},
  resolveSecretRef: state.resolve,
  setOrgSecret: state.set,
}));
vi.mock('./demo-packs', () => ({ declaredDemoPacks: () => ['acme'], readDemoPack: () => state.demo }));

const { bootstrapDemoOrgs } = await import('./demo-orgs');
const pg = new PGlite();
const database = drizzle(pg);

beforeAll(async () => {
  await pg.exec(`
    CREATE SCHEMA app;
    CREATE TABLE app.profiles (
      id uuid PRIMARY KEY DEFAULT gen_random_uuid(), email text UNIQUE, disabled_at timestamptz, removed_at timestamptz,
      agent_settings jsonb DEFAULT '{}', role text DEFAULT 'member', deleted_at timestamptz, active_org_id uuid,
      signed_in_at timestamptz, email_notifications boolean DEFAULT false, slack_thread_notifications boolean DEFAULT true,
      created_at timestamptz DEFAULT now(), updated_at timestamptz DEFAULT now()
    );
    CREATE TABLE app.organizations (
      id uuid PRIMARY KEY DEFAULT gen_random_uuid(), slug text UNIQUE NOT NULL, name text NOT NULL,
      status text NOT NULL DEFAULT 'active', demo_pack text,
      created_by uuid REFERENCES app.profiles(id) ON DELETE SET NULL,
      created_at timestamptz NOT NULL DEFAULT now(), deleted_at timestamptz
    );
    CREATE TABLE app.org_memberships (
      id uuid PRIMARY KEY DEFAULT gen_random_uuid(), org_id uuid REFERENCES app.organizations(id),
      profile_id uuid REFERENCES app.profiles(id) ON DELETE CASCADE, role text NOT NULL,
      created_at timestamptz NOT NULL DEFAULT now(), UNIQUE(org_id, profile_id)
    );
    CREATE TABLE app.audit_events (
      id uuid PRIMARY KEY DEFAULT gen_random_uuid(), org_id uuid, actor_email text, action text,
      target text, metadata jsonb, created_at timestamptz NOT NULL DEFAULT now(),
      stop_start_id text GENERATED ALWAYS AS (CASE WHEN action = 'impersonation.stop' THEN metadata->>'startId' END) STORED
    );
  `);
  // PGlite is single-session: keep real transactions/queries but omit advisory locks and NOTIFY.
  state.db = {
    transaction: (fn: (tx: unknown) => Promise<unknown>) => database.transaction((tx) => fn(new Proxy(tx, {
      get: (target, key) => key === 'execute' ? async () => [] : Reflect.get(target, key, target),
    }))),
  };
});
afterAll(async () => { await pg.close(); });
beforeEach(async () => {
  await pg.exec('TRUNCATE app.audit_events, app.org_memberships, app.organizations, app.profiles CASCADE');
  vi.clearAllMocks();
  vi.stubEnv('MULTI_TENANT', 'true');
  vi.spyOn(console, 'error').mockImplementation(() => {});
  vi.spyOn(console, 'log').mockImplementation(() => {});
  state.demo = { pack: 'acme', label: 'packs/acme/demo', slug: 'acme-freight', name: 'Acme Freight', owners: ['pack@example.test'], admins: [], secrets: [{ name: 'DEMO_TOKEN', env: 'TEST_TOKEN' }], files: { orgYaml: '', semanticYaml: '', knowledgeMd: '' } };
});
afterAll(() => { vi.unstubAllEnvs(); vi.restoreAllMocks(); });
const bootstrap = () => bootstrapDemoOrgs({ env: { DEMO_ORG_PACKS: 'acme', TEST_TOKEN: 'deployment-value' }, admits: () => true });

describe('demo bootstrap provenance', () => {
  it('refuses a user org whose creator FK became NULL, without provisioning anything', async () => {
    const [a, b] = await database.insert(profiles).values([{ email: 'a@example.test' }, { email: 'b@example.test' }]).returning({ id: profiles.id });
    const [org] = await database.insert(organizations).values({ slug: state.demo.slug, name: 'Theirs', createdBy: a.id }).returning();
    await database.insert(orgMemberships).values([
      { orgId: org.id, profileId: a.id, role: 'owner' },
      { orgId: org.id, profileId: b.id, role: 'owner' },
    ]);
    await database.delete(profiles).where(eq(profiles.id, a.id));
    expect(await database.select().from(organizations)).toEqual([{ ...org, createdBy: null }]);
    const memberships = await database.select().from(orgMemberships);

    expect(await bootstrap()).toEqual([{ pack: 'acme', status: 'taken' }]);
    expect(await database.select().from(orgMemberships)).toEqual(memberships);
    expect(memberships).toEqual([expect.objectContaining({ profileId: b.id, role: 'owner' })]);
    expect(await database.select().from(auditEvents)).toEqual([]);
    expect(state.config).not.toHaveBeenCalled();
    expect(state.resolve).not.toHaveBeenCalled();
    expect(state.set).not.toHaveBeenCalled();
    expect(await database.select({ email: profiles.email }).from(profiles)).toEqual([{ email: 'b@example.test' }]);
  });

  it.each([null, 'another-pack'])('refuses existing provenance %s even without an owner', async (demoPack) => {
    await database.insert(organizations).values({ slug: state.demo.slug, name: 'Existing', demoPack });
    expect(await bootstrap()).toEqual([{ pack: 'acme', status: 'taken' }]);
    expect(await database.select().from(orgMemberships)).toEqual([]);
    expect(await database.select().from(auditEvents)).toEqual([]);
    expect(state.config).not.toHaveBeenCalled();
    expect(state.set).not.toHaveBeenCalled();
  });

  it('marks a new org durably and permits idempotent provisioning only for that pack', async () => {
    expect(await bootstrap()).toEqual([expect.objectContaining({ status: 'ready', created: true, membersAdded: ['pack@example.test'] })]);
    expect(await database.select().from(organizations)).toEqual([expect.objectContaining({ demoPack: 'acme', createdBy: null })]);
    expect(state.set).toHaveBeenCalledWith(expect.any(String), 'DEMO_TOKEN', 'deployment-value', 'bootstrap:pack');
    const audit = await database.select().from(auditEvents);
    state.resolve.mockResolvedValueOnce('deployment-value');
    state.set.mockClear();
    expect(await bootstrap()).toEqual([expect.objectContaining({ status: 'ready', created: false, membersAdded: [], secrets: { DEMO_TOKEN: 'unchanged' } })]);
    expect(await database.select().from(auditEvents)).toEqual(audit);
    expect(state.set).not.toHaveBeenCalled();
    expect(state.config).toHaveBeenCalledTimes(2);
  });
});
