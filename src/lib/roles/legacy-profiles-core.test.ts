import { getTableColumns, getTableName, is } from 'drizzle-orm';
import { PgDialect, PgTable } from 'drizzle-orm/pg-core';
import { describe, expect, it } from 'vitest';
import * as schema from '@/lib/db/schema';
import {
  CONFLICT_RULES,
  conflictCountQuery,
  conflictStatements,
  decide,
  mergeExpression,
  moveStatement,
  orgsOfQuery,
  planLegacyProfiles,
  PROFILE_MERGE,
  profileReferences,
  profileUniqueKeys,
  referenceDrift,
  type ProfileRow,
} from './legacy-profiles-core';

const dialect = new PgDialect();
const render = (q: Parameters<PgDialect['sqlToQuery']>[0]) => dialect.sqlToQuery(q);

const columnsOf = (table: string) => {
  const t = Object.values(schema).find((v) => is(v, PgTable) && getTableName(v as PgTable) === table) as PgTable;
  return Object.values(getTableColumns(t)).map((c) => c.name);
};

describe('profileReferences', () => {
  const refs = profileReferences(schema);
  const names = refs.map((r) => `${r.table}.${r.column}`);

  it('finds the foreign keys to profiles in the schema, with or without ON DELETE', () => {
    expect(names).toEqual(expect.arrayContaining([
      'sessions.user_id',
      'org_memberships.profile_id',
      'messages.created_by_user_id', // no action
      'share_links.created_by', // no action
      'session_members.invited_by',
      'warehouse_query_log.acting_user_id',
      'organizations.created_by',
    ]));
    expect(new Set(names).size).toBe(names.length);
    expect(names).not.toContain('profiles.id');
  });

  it('adds the plain-uuid references, which have no foreign key to check', () => {
    expect(refs.find((r) => r.table === 'page_views')).toEqual({ table: 'page_views', column: 'user_id', orgScoped: true, fk: false });
  });

  it('marks a reference org-scoped exactly when its table has org_id', () => {
    for (const ref of refs) expect(ref.orgScoped, ref.table).toBe(columnsOf(ref.table).includes('org_id'));
  });
});

describe('CONFLICT_RULES', () => {
  const key = (k: { table: string; column: string; key: string[] }) => `${k.table}.${k.column} (${[...k.key].sort().join(', ')})`;

  it('covers every unique key that includes a profile reference, and nothing else', () => {
    // A new table with a unique key on a profile column fails here until it gets a rule.
    const fromSchema = [...new Set(profileUniqueKeys(schema).map(key))].sort();
    expect(CONFLICT_RULES.map(key).sort()).toEqual(fromSchema);
  });

  it('merges and filters only on columns its table has', () => {
    for (const rule of CONFLICT_RULES) {
      const columns = columnsOf(rule.table);
      for (const c of [...Object.keys(rule.merge), ...rule.key, ...(rule.where ? [rule.where.column] : [])]) {
        expect(columns, `${rule.table}.${c}`).toContain(c);
      }
    }
    for (const c of Object.keys(PROFILE_MERGE)) expect(columnsOf('profiles')).toContain(c);
  });

  it('ranks every role the membership tables allow', () => {
    const membership = CONFLICT_RULES.find((r) => r.table === 'org_memberships')!;
    expect(membership.merge.role).toEqual({ kind: 'rank', order: [...schema.PROFILE_ROLES].reverse() });
  });
});

describe('statements', () => {
  const legacy = '11111111-1111-1111-1111-111111111111';
  const survivor = '22222222-2222-2222-2222-222222222222';

  it('keeps the higher-ranked role, and an unknown one never wins', () => {
    const { sql, params } = render(mergeExpression('role', { kind: 'rank', order: ['member', 'admin', 'owner'] }));
    expect(sql).toBe(
      'CASE WHEN coalesce(array_position(ARRAY[$1, $2, $3]::text[], "l"."role"), 0) > coalesce(array_position(ARRAY[$4, $5, $6]::text[], "s"."role"), 0) THEN "l"."role" ELSE "s"."role" END',
    );
    expect(params).toEqual(['member', 'admin', 'owner', 'member', 'admin', 'owner']);
  });

  it('merges a colliding membership into the survivor, then deletes the legacy one', () => {
    const rule = CONFLICT_RULES.find((r) => r.table === 'org_memberships')!;
    const [update, del] = conflictStatements(rule, legacy, survivor, true).map(render);
    expect(update.sql).toMatch(/^UPDATE "app"."org_memberships" AS s SET "role" = CASE .* END, "created_at" = LEAST\("s"."created_at", "l"."created_at"\) FROM "app"."org_memberships" AS l WHERE /);
    expect(update.sql).toContain('"l"."profile_id" = $7::uuid AND "s"."profile_id" = $8::uuid AND "s"."org_id" = "l"."org_id"');
    expect(update.params.slice(-2)).toEqual([legacy, survivor]);
    expect(del.sql).toBe(
      'DELETE FROM "app"."org_memberships" AS l USING "app"."org_memberships" AS s WHERE "l"."profile_id" = $1::uuid AND "s"."profile_id" = $2::uuid AND "s"."org_id" = "l"."org_id" RETURNING l.org_id',
    );
  });

  it("drops a legacy duplicate with nothing to merge, under a partial index's predicate", () => {
    const rule = CONFLICT_RULES.find((r) => r.table === 'notifications')!;
    const statements = conflictStatements(rule, legacy, survivor, true).map(render);
    expect(statements).toHaveLength(1);
    expect(statements[0].sql).toContain('"s"."comment_id" = "l"."comment_id" AND "l"."type" = $3 AND "s"."type" = $4 RETURNING l.org_id');
    expect(statements[0].params).toEqual([legacy, survivor, 'comment_mention', 'comment_mention']);
  });

  it('returns no org for a table without org_id', () => {
    const rule = CONFLICT_RULES.find((r) => r.table === 'session_members')!;
    expect(render(conflictStatements(rule, legacy, survivor, false).at(-1)!).sql).toMatch(/RETURNING NULL::uuid AS org_id$/);
    expect(render(moveStatement({ table: 'messages', column: 'created_by_user_id', orgScoped: false, fk: true }, legacy, survivor)).sql).toBe(
      'UPDATE "app"."messages" SET "created_by_user_id" = $1::uuid WHERE "created_by_user_id" = $2::uuid RETURNING NULL::uuid AS org_id',
    );
  });

  it('counts a legacy row once when it collides with the survivor or a profile merged into it earlier', () => {
    const earlier = '33333333-3333-3333-3333-333333333333';
    const rule = CONFLICT_RULES.find((r) => r.table === 'agent_memories')!;
    const { sql, params } = render(conflictCountQuery(rule, legacy, [survivor, earlier]));
    expect(sql).toBe(
      'SELECT count(*)::int AS n FROM "app"."agent_memories" AS l WHERE "l"."user_id" = $1::uuid AND EXISTS (SELECT 1 FROM "app"."agent_memories" AS s WHERE "s"."user_id" IN ($2::uuid, $3::uuid) AND "s"."org_id" = "l"."org_id" AND "s"."path" = "l"."path")',
    );
    expect(params).toEqual([legacy, survivor, earlier]);
  });

  it("reads a profile's orgs from the org-scoped references only", () => {
    const { sql } = render(orgsOfQuery([
      { table: 'sessions', column: 'user_id', orgScoped: true, fk: true },
      { table: 'messages', column: 'created_by_user_id', orgScoped: false, fk: true },
      { table: 'runs', column: 'user_id', orgScoped: true, fk: true },
    ], legacy));
    expect(sql).toBe('SELECT org_id FROM "app"."sessions" WHERE "user_id" = $1::uuid UNION SELECT org_id FROM "app"."runs" WHERE "user_id" = $2::uuid');
  });
});

describe('referenceDrift', () => {
  const refs = [
    { table: 'sessions', column: 'user_id', orgScoped: true, fk: true },
    { table: 'page_views', column: 'user_id', orgScoped: true, fk: false },
  ];

  it('is empty when the catalog has exactly the foreign keys', () => {
    expect(referenceDrift(refs, [{ table: 'sessions', column: 'user_id' }])).toEqual({ missing: [], extra: [] });
  });

  it("names a catalog foreign key the schema doesn't know, and a schema one the catalog lacks", () => {
    expect(referenceDrift(refs, [{ table: 'gadgets', column: 'owner_id' }])).toEqual({ missing: ['gadgets.owner_id'], extra: ['sessions.user_id'] });
  });
});

let seq = 0;
function profile(email: string | null, extra: Partial<ProfileRow> = {}): ProfileRow {
  seq++;
  return {
    id: `00000000-0000-0000-0000-${String(seq).padStart(12, '0')}`,
    email,
    role: 'member',
    disabledAt: null,
    removedAt: null,
    deletedAt: null,
    createdAt: new Date(Date.UTC(2025, 0, seq)),
    ...extra,
  };
}

describe('decide', () => {
  it('normalizes in place with no twin, even a disabled profile', () => {
    expect(decide(profile('Bob@Acme.com'), null)).toEqual({ action: 'lowercase', target: 'bob@acme.com' });
    expect(decide(profile('Bob@Acme.com', { disabledAt: new Date() }), null)).toEqual({ action: 'lowercase', target: 'bob@acme.com' });
  });

  it('trims as sign-in does', () => {
    expect(decide(profile(' bob@acme.com\t'), null)).toEqual({ action: 'lowercase', target: 'bob@acme.com' });
  });

  it('merges into an active twin', () => {
    const twin = profile('bob@acme.com');
    expect(decide(profile('Bob@Acme.com'), twin)).toEqual({ action: 'merge', target: 'bob@acme.com', survivorId: twin.id });
  });

  it('leaves it to the operator when either side is disabled, removed or deleted', () => {
    const twin = profile('bob@acme.com');
    expect(decide(profile('Bob@Acme.com', { removedAt: new Date() }), twin)).toMatchObject({ action: 'skip', reason: 'legacy profile is removed; bob@acme.com exists' });
    expect(decide(profile('Bob@Acme.com'), { ...twin, disabledAt: new Date() })).toMatchObject({ action: 'skip', survivorId: twin.id, reason: 'bob@acme.com is disabled' });
  });

  it('skips a profile with nothing to fix', () => {
    expect(decide(profile('bob@acme.com'), null)).toMatchObject({ action: 'skip', reason: 'already normalized' });
    expect(decide(profile(null, { deletedAt: new Date() }), null)).toMatchObject({ action: 'skip', reason: 'no email' });
  });
});

describe('planLegacyProfiles', () => {
  it('plans each legacy profile oldest first, against the normalized rows', () => {
    const alone = profile('Carol@Acme.com');
    const twin = profile('dave@acme.com');
    const dave = profile('DAVE@acme.com');
    const unrelated = profile('erin@acme.com');
    const plan = planLegacyProfiles([dave, unrelated, twin, alone]);
    expect(plan.map((p) => [p.profile.id, p.decision])).toEqual([
      [alone.id, { action: 'lowercase', target: 'carol@acme.com' }],
      [dave.id, { action: 'merge', target: 'dave@acme.com', survivorId: twin.id }],
    ]);
  });

  it('with several legacy rows and no normalized one, normalizes the oldest and merges the rest into it', () => {
    const oldest = profile('Bob@Acme.com');
    const newer = profile('BOB@ACME.COM');
    const plan = planLegacyProfiles([newer, oldest]);
    expect(plan.map((p) => p.decision)).toEqual([
      { action: 'lowercase', target: 'bob@acme.com' },
      { action: 'merge', target: 'bob@acme.com', survivorId: oldest.id },
    ]);
  });

  it('checks each merge for collisions with the survivor and the legacy rows merged into it before', () => {
    const twin = profile('user@x.com');
    const first = profile('User@x.com');
    const second = profile('USER@x.com');
    const other = profile('Other@x.com');
    const plan = planLegacyProfiles([second, twin, other, first]);
    expect(plan.map((p) => [p.profile.id, p.merge?.collidesWith])).toEqual([
      [first.id, [twin.id]],
      [second.id, [twin.id, first.id]],
      [other.id, undefined],
    ]);
  });

  it("shows the survivor's role after each merge: the higher of the two, carried to the next", () => {
    const twin = profile('user@x.com', { role: 'member' });
    const owner = profile('User@x.com', { role: 'owner' });
    const admin = profile('USER@x.com', { role: 'admin' });
    expect(planLegacyProfiles([twin, owner, admin]).map((p) => p.merge?.role)).toEqual([
      { from: 'member', to: 'owner' },
      { from: 'owner', to: 'owner' },
    ]);
  });

  it('chains merges into a legacy row normalized in place, with its role', () => {
    const oldest = profile('Bob@Acme.com', { role: 'admin' });
    const newer = profile('BOB@ACME.COM', { role: 'member' });
    expect(planLegacyProfiles([newer, oldest])[1].merge).toEqual({ collidesWith: [oldest.id], role: { from: 'admin', to: 'admin' } });
  });

  it('a disabled oldest row is normalized and then blocks merging the rest', () => {
    const oldest = profile('Bob@Acme.com', { disabledAt: new Date() });
    const newer = profile('BOB@acme.com');
    expect(planLegacyProfiles([oldest, newer]).map((p) => p.decision.action)).toEqual(['lowercase', 'skip']);
  });

  it('has nothing to do when every email is normalized', () => {
    expect(planLegacyProfiles([profile('a@acme.com'), profile(null)])).toEqual([]);
  });
});
