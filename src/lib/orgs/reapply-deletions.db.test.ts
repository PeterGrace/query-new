import pg from 'pg';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import type { AuditEventRow } from '@/lib/audit';

/**
 * Re-applying deletions after a backup restore, against a real, migrated
 * Postgres: rows are snapshotted (the backup), orgs and an account are then
 * deleted, restored, purged, the deployment org's audit log is exported as the
 * admin export writes it, the snapshot's rows are put back (the restore), and
 * the tool runs on the export. Runs only with ORG_DELETION_DB_TESTS=1 and
 * DATABASE_URL.
 */
describe.runIf(process.env.ORG_DELETION_DB_TESTS === '1')('re-applying deletions after a restore, against Postgres', async () => {
  const { getLockPool, getPool } = await import('@/lib/db');
  const { SINGLE_ORG_ID } = await import('@/lib/db/schema');
  const { listAuditEvents } = await import('@/lib/audit');
  const { keysetCsvStream } = await import('@/lib/admin-log-export');
  const { deleteOwnAccount, deletedUserPseudonym, runPendingAuditRewrites } = await import('@/lib/roles/account-deletion');
  const deletion = await import('./deletion');
  const { parseAuditExport, planReapply, purgesAfterExport, reapplyDeletions, REAPPLIED_ACTIONS } = await import('./reapply-deletions');

  const admin = new pg.Client({ connectionString: process.env.DATABASE_URL });
  const run = crypto.randomUUID().slice(0, 8);
  const DAY = 24 * 60 * 60 * 1000;
  const q = async <T extends pg.QueryResultRow = Record<string, unknown>>(text: string, params: unknown[] = []) => (await admin.query<T>(text, params)).rows;
  const email = (who: string) => `reapply-${who}-${run}@example.test`;
  const slug = (tag: string) => `reapply-${tag}-${run}`;
  const orgs: Record<string, string> = {};
  const users: Record<string, string> = {};

  async function org(tag: string, owner: string) {
    const [{ id }] = await q<{ id: string }>(`INSERT INTO app.organizations (slug, name) VALUES ($1, $1) RETURNING id`, [slug(tag)]);
    orgs[tag] = id;
    const [{ id: user }] = await q<{ id: string }>(`INSERT INTO app.profiles (email, active_org_id) VALUES ($1, $2) RETURNING id`, [email(owner), id]);
    users[owner] = user;
    await q(`INSERT INTO app.org_memberships (org_id, profile_id, role) VALUES ($1, $2, 'owner')`, [id, user]);
    await q(`INSERT INTO app.sessions (org_id, user_id, title) VALUES ($1, $2, 's')`, [id, user]);
    await q(`INSERT INTO app.org_data_keys (id, org_id, wrapped_key, master_key_id) VALUES (gen_random_uuid(), $1, '\\x00', 'test')`, [id]);
  }

  /** Moves an org's deletion `days` back, in its row and in its audit events' purgeAfter, as if it were made then. */
  async function backdate(tag: string, days: number) {
    const [{ deleted_at }] = await q<{ deleted_at: Date }>(
      `UPDATE app.organizations SET deleted_at = deleted_at - make_interval(days => $2) WHERE id = $1 RETURNING deleted_at`,
      [orgs[tag], days],
    );
    await q(`UPDATE app.audit_events SET metadata = jsonb_set(metadata, '{purgeAfter}', to_jsonb($3::text)) WHERE action = 'org.delete' AND target IN ($1, $2)`, [
      orgs[tag],
      slug(tag),
      deletion.purgeAfter(deleted_at).toISOString(),
    ]);
  }

  // What the backup holds and the restore puts back: the rows of the test's orgs and people.
  const CHILD_TABLES = ['org_memberships', 'sessions', 'agent_memories', 'org_data_keys', 'audit_events'];
  /** The deployment org's audit rows about the test's orgs and people. */
  const platformRows = () => `org_id = '${SINGLE_ORG_ID}' AND (target = ANY($1::text[]) OR target = ANY($2::text[]))`;
  const ids = () => [Object.values(orgs), Object.values(users).map(deletedUserPseudonym)];
  /** A child table's rows of the test: its orgs', and for the audit log the deployment org's about them. */
  const childRows = (table: string) => `(org_id::text = ANY($1::text[]) OR (${table === 'audit_events' ? platformRows() : '$2::text[] IS NULL'}))`;
  type Snapshot = Record<string, unknown[]>;

  async function snapshot(): Promise<Snapshot> {
    const rows = async (table: string, where: string, params: unknown[]) =>
      (await q<{ row: unknown }>(`SELECT to_jsonb(t) AS row FROM app."${table}" t WHERE ${where}`, params)).map((r) => r.row);
    const snap: Snapshot = {
      organizations: await rows('organizations', 'id = ANY($1::uuid[])', [Object.values(orgs)]),
      profiles: await rows('profiles', 'id = ANY($1::uuid[])', [Object.values(users)]),
      pending_audit_rewrites: await rows('pending_audit_rewrites', 'profile_id = ANY($1::uuid[])', [Object.values(users)]),
    };
    for (const table of CHILD_TABLES) snap[table] = await rows(table, childRows(table), ids());
    return snap;
  }

  async function restore(snap: Snapshot) {
    for (const row of snap.organizations) {
      await q(`INSERT INTO app.organizations SELECT * FROM jsonb_populate_record(NULL::app.organizations, $1) ON CONFLICT (id) DO NOTHING`, [row]);
      await q(`UPDATE app.organizations o SET status = s.status, deleted_at = s.deleted_at FROM jsonb_populate_record(NULL::app.organizations, $1) s WHERE o.id = s.id`, [row]);
    }
    for (const row of snap.profiles) {
      await q(
        `UPDATE app.profiles p SET email = s.email, role = s.role, disabled_at = s.disabled_at, removed_at = s.removed_at, deleted_at = s.deleted_at,
                active_org_id = s.active_org_id, agent_settings = s.agent_settings
           FROM jsonb_populate_record(NULL::app.profiles, $1) s WHERE p.id = s.id`,
        [row],
      );
    }
    await q(`DELETE FROM app.pending_audit_rewrites WHERE profile_id = ANY($1::uuid[])`, [Object.values(users)]);
    for (const row of snap.pending_audit_rewrites) {
      await q(`INSERT INTO app.pending_audit_rewrites SELECT * FROM jsonb_populate_record(NULL::app.pending_audit_rewrites, $1)`, [row]);
    }
    for (const table of CHILD_TABLES) {
      await q(`DELETE FROM app."${table}" WHERE ${childRows(table)}`, ids());
      // An explicit column list: a generated column (audit_events.stop_start_id) rejects any explicit value, NULL included.
      const cols = (
        await q<{ column_name: string }>(
          `SELECT column_name FROM information_schema.columns WHERE table_schema = 'app' AND table_name = $1 AND is_generated = 'NEVER' ORDER BY ordinal_position`,
          [table],
        )
      )
        .map((c) => `"${c.column_name}"`)
        .join(', ');
      for (const row of snap[table]) {
        await q(`INSERT INTO app."${table}" (${cols}) SELECT ${cols} FROM jsonb_populate_record(NULL::app."${table}", $1)`, [row]);
      }
    }
  }

  /** The deployment org's audit log for each action, as Settings → Admin → Audit log → Export writes it. */
  async function exportAuditLog(): Promise<string[]> {
    return Promise.all(
      REAPPLIED_ACTIONS.map((action) =>
        new Response(
          keysetCsvStream({
            columns: ['created_at', 'actor_email', 'action', 'target', 'metadata'],
            toRow: (e: AuditEventRow) => [e.createdAt, e.actorEmail, e.action, e.target, e.metadata],
            fetchPage: (limit, cursor) => listAuditEvents(SINGLE_ORG_ID, { action }, { limit, cursor }),
          }),
        ).text(),
      ),
    );
  }

  /** The tool, on the export, limited to this test's orgs and people: other suites write to the same log meanwhile. */
  async function reapply(files: string[], apply: boolean) {
    const mine = new Set(ids().flat());
    const events = files.flatMap((file) => parseAuditExport(file)).filter((e) => mine.has(e.target ?? ''));
    return reapplyDeletions(planReapply(events), { apply });
  }

  const platformEventCount = async () => (await q<{ n: number }>(`SELECT count(*)::int AS n FROM app.audit_events WHERE ${platformRows()}`, ids()))[0].n;

  beforeAll(async () => {
    await admin.connect();
    for (const tag of ['recent', 'late', 'purged', 'restored', 'home']) await org(tag, `${tag}-owner`);
    const [{ id: cat }] = await q<{ id: string }>(`INSERT INTO app.profiles (email, active_org_id) VALUES ($1, $2) RETURNING id`, [email('cat'), orgs.home]);
    users.cat = cat;
    await q(`INSERT INTO app.org_memberships (org_id, profile_id, role) VALUES ($1, $2, 'member')`, [orgs.home, cat]);
    await q(`INSERT INTO app.sessions (org_id, user_id, title) VALUES ($1, $2, 'cat''s')`, [orgs.home, cat]);
    await q(`INSERT INTO app.agent_memories (org_id, user_id, path, content) VALUES ($1, $2, '/memories/cat.md', 'private')`, [orgs.home, cat]);
    await q(`INSERT INTO app.audit_events (org_id, actor_email, action, target) VALUES ($1, $2, 'user.add', 'x@example.test')`, [orgs.home, email('cat')]);
  });

  afterAll(async () => {
    const orgIds = Object.values(orgs);
    for (const table of CHILD_TABLES) await q(`DELETE FROM app."${table}" WHERE org_id = ANY($1)`, [orgIds]);
    await q(`DELETE FROM app.audit_events WHERE ${platformRows()}`, ids());
    await q(`DELETE FROM app.pending_audit_rewrites WHERE profile_id = ANY($1)`, [Object.values(users)]);
    await q(`DELETE FROM app.profiles WHERE id = ANY($1)`, [Object.values(users)]);
    await q(`DELETE FROM app.organizations WHERE id = ANY($1)`, [orgIds]);
    await admin.end();
    await getPool().end();
    await getLockPool().end();
  });

  it('re-applies what the restore undid, writes nothing in a dry run, and changes nothing on a rerun', async () => {
    const backup = await snapshot();

    // After the backup: deletions, one restored, one purged, and an account deleted.
    for (const tag of ['recent', 'late', 'purged', 'restored']) {
      await deletion.requestOrgDeletion({ orgId: orgs[tag], actorEmail: email(`${tag}-owner`), confirmSlug: slug(tag) });
    }
    await deletion.restoreOrg({ orgId: orgs.restored, actorEmail: 'ops@example.test' });
    await backdate('late', 31);
    await backdate('purged', 31);
    expect(await deletion.purgeOrgNow(orgs.purged)).toMatchObject({ dataKeysDestroyed: 1 });
    await deleteOwnAccount({ profileId: users.cat, email: email('cat'), confirmEmail: email('cat') });
    const [recentBefore] = await q<{ deleted_at: Date }>(`SELECT deleted_at FROM app.organizations WHERE id = $1`, [orgs.recent]);
    const [lateBefore] = await q<{ deleted_at: Date }>(`SELECT deleted_at FROM app.organizations WHERE id = $1`, [orgs.late]);

    const files = await exportAuditLog();
    await restore(backup);
    const statuses = async () =>
      Object.fromEntries(
        (await q<{ id: string; status: string }>(`SELECT id, status FROM app.organizations WHERE id = ANY($1)`, [Object.values(orgs)])).map((r) => [r.id, r.status]),
      );
    expect(Object.values(await statuses())).toEqual(['active', 'active', 'active', 'active', 'active']);
    expect(await q(`SELECT email FROM app.profiles WHERE id = $1`, [users.cat])).toEqual([{ email: email('cat') }]);

    // Dry run: says what it would do, writes nothing.
    const events = await platformEventCount();
    const dry = await reapply(files, false);
    expect(dry.map((o) => o.result)).toEqual([
      expect.stringMatching(/^would delete .*purge due/),
      expect.stringMatching(/^would delete .*would purge now/),
      expect.stringMatching(/^would delete .*would purge now/),
      'already active',
      'would delete the account',
    ]);
    expect(Object.values(await statuses())).toEqual(['active', 'active', 'active', 'active', 'active']);
    expect(await platformEventCount()).toBe(events);

    const applied = await reapply(files, true);
    expect(applied.filter((o) => o.failed)).toEqual([]);
    expect(applied.map((o) => [o.step.kind, 'orgId' in o.step ? o.step.orgId : o.step.kind === 'account.delete' ? o.step.profileId : null])).toEqual([
      ['org.delete', orgs.recent],
      ['org.delete', orgs.late],
      ['org.purge', orgs.purged],
      ['org.restore', orgs.restored],
      ['account.delete', users.cat],
    ]);
    // Deleted again with its original time, and waiting for its purge as before.
    expect(await q(`SELECT status, deleted_at FROM app.organizations WHERE id = $1`, [orgs.recent])).toEqual([{ status: 'deleted', deleted_at: recentBefore.deleted_at }]);
    expect(lateBefore.deleted_at.getTime()).toBeLessThan(Date.now() - 30 * DAY);
    // Past their window: purged at once, data keys first.
    for (const tag of ['late', 'purged']) {
      expect(await q(`SELECT 1 FROM app.organizations WHERE id = $1`, [orgs[tag]])).toEqual([]);
      expect(await q(`SELECT 1 FROM app.org_data_keys WHERE org_id = $1`, [orgs[tag]])).toEqual([]);
      expect(await q(`SELECT 1 FROM app.sessions WHERE org_id = $1`, [orgs[tag]])).toEqual([]);
    }
    expect(applied[1].result).toMatch(/purged \(\d+ row\(s\), 1 data key\(s\) destroyed\)/);
    // Restored after its deletion: left active.
    expect(await q(`SELECT status FROM app.organizations WHERE id = $1`, [orgs.restored])).toEqual([{ status: 'active' }]);
    // The account: erased again, its content handed to the org's owner, its email gone from the org's log.
    const pseudonym = deletedUserPseudonym(users.cat);
    expect(await q(`SELECT email, deleted_at IS NOT NULL AS deleted FROM app.profiles WHERE id = $1`, [users.cat])).toEqual([{ email: null, deleted: true }]);
    expect(await q(`SELECT 1 FROM app.org_memberships WHERE profile_id = $1`, [users.cat])).toEqual([]);
    expect(await q(`SELECT 1 FROM app.agent_memories WHERE user_id = $1`, [users.cat])).toEqual([]);
    expect(await q(`SELECT user_id FROM app.sessions WHERE org_id = $1 AND title = 'cat''s'`, [orgs.home])).toEqual([{ user_id: users['home-owner'] }]);
    expect(await q(`SELECT actor_email FROM app.audit_events WHERE org_id = $1 AND action = 'user.add'`, [orgs.home])).toEqual([{ actor_email: pseudonym }]);
    // Audited, as the re-apply.
    expect(
      await q(`SELECT action, target, metadata->>'reapplied' AS reapplied FROM app.audit_events WHERE ${platformRows()} AND actor_email = $3 ORDER BY action, target`, [
        ...ids(),
        deletion.DELETION_REAPPLY_ACTOR,
      ]),
    ).toEqual(
      [
        { action: 'org.delete', target: orgs.late, reapplied: 'true' },
        { action: 'org.delete', target: orgs.purged, reapplied: 'true' },
        { action: 'org.delete', target: orgs.recent, reapplied: 'true' },
        { action: 'user.delete_account', target: pseudonym, reapplied: 'true' },
      ].sort((a, b) => (a.action + a.target < b.action + b.target ? -1 : 1)),
    );

    // Rerun: nothing left to do, nothing written.
    const after = await platformEventCount();
    const rerun = await reapply(files, true);
    expect(rerun.map((o) => o.result)).toEqual([
      expect.stringMatching(/^already deleted; purge due/),
      expect.stringMatching(/^nothing to do/),
      expect.stringMatching(/^nothing to do/),
      'already active',
      'already deleted',
    ]);
    expect(await platformEventCount()).toBe(after);
  });

  it('restores an org deleted before the backup and restored after it, so the purge leaves it', async () => {
    for (const tag of ['back', 'orphan']) {
      await org(tag, `${tag}-owner`);
      await deletion.requestOrgDeletion({ orgId: orgs[tag], actorEmail: email(`${tag}-owner`), confirmSlug: slug(tag) });
      await backdate(tag, 10);
    }
    const [{ deleted_at: deletedAt }] = await q<{ deleted_at: Date }>(`SELECT deleted_at FROM app.organizations WHERE id = $1`, [orgs.back]);
    const backup = await snapshot();

    // After the backup: both restored. In the recovered database the orphan's sole owner is disabled.
    for (const tag of ['back', 'orphan']) await deletion.restoreOrg({ orgId: orgs[tag], actorEmail: 'ops@example.test' });
    const files = await exportAuditLog();
    await restore(backup);
    await q(`UPDATE app.profiles SET disabled_at = now() WHERE id = $1`, [users['orphan-owner']]);
    const status = async (tag: string) => (await q(`SELECT status, deleted_at FROM app.organizations WHERE id = $1`, [orgs[tag]]))[0];
    expect(await status('back')).toEqual({ status: 'deleted', deleted_at: deletedAt });

    const only = (tags: string[]) => {
      const mine = new Set(tags.map((t) => orgs[t]));
      const events = files.flatMap((file) => parseAuditExport(file)).filter((e) => mine.has(e.target ?? ''));
      return planReapply(events);
    };
    // Dry run: shows the restore, and the refusal, writing nothing.
    const events = await platformEventCount();
    const dry = await reapplyDeletions(only(['back', 'orphan']), { apply: false });
    expect(dry.map((o) => [o.step.kind, o.result, o.failed])).toEqual([
      ['org.restore', expect.stringMatching(/^would restore \(deleted_at /), undefined],
      ['org.restore', expect.stringMatching(/no active owner.*purge/), true],
    ]);
    expect(await status('back')).toEqual({ status: 'deleted', deleted_at: deletedAt });
    expect(await platformEventCount()).toBe(events);

    const applied = await reapplyDeletions(only(['back', 'orphan']), { apply: true });
    expect(applied.map((o) => o.failed)).toEqual([undefined, true]);
    expect(await status('back')).toEqual({ status: 'active', deleted_at: null });
    expect(await status('orphan')).toEqual({ status: 'deleted', deleted_at: expect.any(Date) });
    expect(
      await q(`SELECT action, metadata->>'reapplied' AS reapplied FROM app.audit_events WHERE org_id = $1 AND target = $2 AND actor_email = $3`, [
        SINGLE_ORG_ID,
        orgs.back,
        deletion.DELETION_REAPPLY_ACTOR,
      ]),
    ).toEqual([{ action: 'org.restore', reapplied: 'true' }]);

    // The purge, once the old deletion's window has passed, leaves it; a rerun changes nothing.
    expect(await deletion.listDeletedOrgs()).not.toContainEqual(expect.objectContaining({ id: orgs.back }));
    expect(await deletion.purgeOrgNow(orgs.back, new Date(deletedAt.getTime() + 31 * DAY))).toMatchObject({ skipped: true });
    expect(await status('back')).toEqual({ status: 'active', deleted_at: null });
    expect(await q(`SELECT 1 FROM app.org_data_keys WHERE org_id = $1`, [orgs.back])).toHaveLength(1);
    expect((await reapplyDeletions(only(['back']), { apply: true })).map((o) => o.result)).toEqual(['already active']);
  });

  it('past the window: restores an org whose data key is there, refuses one whose key is gone, and reports one purged since the recovery', async () => {
    const tags = ['kept', 'shredded', 'gone'];
    for (const tag of tags) {
      await org(tag, `${tag}-owner`);
      await deletion.requestOrgDeletion({ orgId: orgs[tag], actorEmail: email(`${tag}-owner`), confirmSlug: slug(tag) });
      await backdate(tag, 10);
    }
    const backup = await snapshot();
    for (const tag of tags) await deletion.restoreOrg({ orgId: orgs[tag], actorEmail: 'ops@example.test' });
    const files = await exportAuditLog();
    await restore(backup);
    // The recovered database comes up after their windows have passed. Its purge has started on one
    // (the data key goes first) and finished another, before the tool runs.
    for (const tag of tags) await backdate(tag, 25);
    await q(`DELETE FROM app.org_data_keys WHERE org_id = $1`, [orgs.shredded]);
    expect(await deletion.purgeOrgNow(orgs.gone)).toMatchObject({ dataKeysDestroyed: 1 });
    const status = async (tag: string) => (await q(`SELECT status FROM app.organizations WHERE id = $1`, [orgs[tag]]))[0];

    const mine = new Set(tags.map((t) => orgs[t]));
    const events = files.flatMap((file) => parseAuditExport(file)).filter((e) => mine.has(e.target ?? ''));
    const plan = planReapply(events);
    expect((await purgesAfterExport(events, plan)).filter((p) => mine.has(p.orgId))).toEqual([{ orgId: orgs.gone, at: expect.any(Date), expected: false }]);

    const expected = [
      ['org.restore', orgs.kept, expect.stringMatching(/^would restore \(deleted_at /), undefined],
      ['org.restore', orgs.shredded, expect.stringMatching(/Past its window with no data key.*stays deleted/), true],
      ['org.restore', orgs.gone, expect.stringMatching(/^nothing to do: not in this database/), undefined],
    ];
    const rows = (outcomes: Awaited<ReturnType<typeof reapplyDeletions>>) => outcomes.map((o) => [o.step.kind, 'orgId' in o.step ? o.step.orgId : '', o.result, o.failed]);

    // Dry run: the same refusal, nothing written.
    const before = await platformEventCount();
    expect(rows(await reapplyDeletions(plan, { apply: false }))).toEqual(expected);
    expect(await status('kept')).toEqual({ status: 'deleted' });
    expect(await platformEventCount()).toBe(before);

    // Apply: the refused step fails (the script exits non-zero), the others go through.
    const applied = await reapplyDeletions(plan, { apply: true });
    expect(rows(applied)).toEqual([[...expected[0].slice(0, 2), expect.stringMatching(/^restored \(deleted_at /), undefined], expected[1], expected[2]]);
    expect(await status('kept')).toEqual({ status: 'active' });
    expect(await q(`SELECT 1 FROM app.org_data_keys WHERE org_id = $1`, [orgs.kept])).toHaveLength(1);
    expect(await status('shredded')).toEqual({ status: 'deleted' });
    expect(
      await q(`SELECT 1 FROM app.audit_events WHERE org_id = $1 AND target = $2 AND actor_email = $3`, [SINGLE_ORG_ID, orgs.shredded, deletion.DELETION_REAPPLY_ACTOR]),
    ).toEqual([]);
  });

  it("deletes the account even when its audit rewrite fails, and the sweep retries the rewrite", async () => {
    const [{ id: eve }] = await q<{ id: string }>(`INSERT INTO app.profiles (email, active_org_id) VALUES ($1, $2) RETURNING id`, [email('eve'), orgs.home]);
    users.eve = eve;
    await q(`INSERT INTO app.org_memberships (org_id, profile_id, role) VALUES ($1, $2, 'member')`, [orgs.home, eve]);
    await q(`INSERT INTO app.audit_events (org_id, actor_email, action, target) VALUES ($1, $2, 'user.add', 'y@example.test')`, [orgs.home, email('eve')]);
    const pseudonym = deletedUserPseudonym(eve);
    const plan = planReapply([{ createdAt: new Date(), actorEmail: pseudonym, action: 'user.delete_account', target: pseudonym, metadata: null }]);
    const eveAuditActor = async () => (await q(`SELECT actor_email FROM app.audit_events WHERE org_id = $1 AND action = 'user.add' AND target = 'y@example.test'`, [orgs.home]))[0];

    // The rewrite fails part way, as a dropped connection or a statement timeout would.
    const fn = `app.reapply_fail_${run}`;
    await q(`CREATE FUNCTION ${fn}() RETURNS trigger LANGUAGE plpgsql AS $$ BEGIN RAISE EXCEPTION 'injected audit rewrite failure'; END $$`);
    await q(`CREATE TRIGGER reapply_fail_${run} BEFORE UPDATE ON app.audit_events FOR EACH ROW WHEN (OLD.actor_email = '${email('eve')}') EXECUTE FUNCTION ${fn}()`);
    try {
      // The deletion committed before the rewrite ran: the step is done.
      const applied = await reapplyDeletions(plan, { apply: true });
      expect(applied.map((o) => [o.result, o.failed])).toEqual([[expect.stringMatching(/^deleted the account/), undefined]]);
      expect((await q(`SELECT email, deleted_at IS NOT NULL AS deleted FROM app.profiles WHERE id = $1`, [eve]))[0]).toEqual({ email: null, deleted: true });
      expect(await eveAuditActor()).toEqual({ actor_email: email('eve') });
      expect(await q(`SELECT email, attempts FROM app.pending_audit_rewrites WHERE profile_id = $1`, [eve])).toEqual([{ email: email('eve'), attempts: 1 }]);
    } finally {
      await q(`DROP TRIGGER reapply_fail_${run} ON app.audit_events`);
      await q(`DROP FUNCTION ${fn}()`);
    }

    // The sweep, once it's due: rewritten, and the record (with the email) gone.
    await runPendingAuditRewrites(new Date(Date.now() + 2 * 60 * 60 * 1000), [eve]);
    expect(await eveAuditActor()).toEqual({ actor_email: pseudonym });
    expect(await q(`SELECT 1 FROM app.pending_audit_rewrites WHERE profile_id = $1`, [eve])).toEqual([]);
    expect((await reapplyDeletions(plan, { apply: true })).map((o) => o.result)).toEqual(['already deleted']);
  });

  /** Rejects unless `p` settles within `ms`: past that it is waiting on a lock. */
  async function within<T>(p: Promise<T>, ms = 5000): Promise<T> {
    let timer: ReturnType<typeof setTimeout> | undefined;
    const late = new Promise<never>((_, reject) => (timer = setTimeout(() => reject(new Error(`still waiting after ${ms} ms`)), ms)));
    try {
      return await Promise.race([p, late]);
    } finally {
      clearTimeout(timer);
    }
  }

  /** A member of the home org, with an audit row naming them for the rewrite to find. */
  async function homeMember(who: string) {
    const [{ id }] = await q<{ id: string }>(`INSERT INTO app.profiles (email, active_org_id) VALUES ($1, $2) RETURNING id`, [email(who), orgs.home]);
    users[who] = id;
    await q(`INSERT INTO app.org_memberships (org_id, profile_id, role) VALUES ($1, $2, 'member')`, [orgs.home, id]);
    await q(`INSERT INTO app.audit_events (org_id, actor_email, action, target) VALUES ($1, $2, 'user.add', 'z@example.test')`, [orgs.home, email(who)]);
    return id;
  }
  const accountPlan = (id: string) =>
    planReapply([{ createdAt: new Date(), actorEmail: deletedUserPseudonym(id), action: 'user.delete_account', target: deletedUserPseudonym(id), metadata: null }]);

  it("doesn't hold the role lock through an account's audit scan: a role change and an invite acceptance meanwhile don't wait", async () => {
    const { changeOrgMemberAccess, acceptOrgInvites } = await import('@/lib/roles/org-members');
    const fay = await homeMember('fay');
    const gus = await homeMember('gus');
    await q(`INSERT INTO app.org_invites (org_id, email, role, invited_by) VALUES ($1, $2, 'member', $3)`, [orgs.home, email('hal'), users['home-owner']]);

    // The scan stalls on fay's audit row until the test lets it go: a slow batch.
    const gate = parseInt(run.slice(0, 7), 16);
    const fn = `app.reapply_gate_${run}`;
    await q(`CREATE FUNCTION ${fn}() RETURNS trigger LANGUAGE plpgsql AS $$ BEGIN PERFORM pg_advisory_xact_lock(1434, ${gate}); RETURN NEW; END $$`);
    await q(`CREATE TRIGGER reapply_gate_${run} BEFORE UPDATE ON app.audit_events FOR EACH ROW WHEN (OLD.actor_email = '${email('fay')}') EXECUTE FUNCTION ${fn}()`);
    await q(`SELECT pg_advisory_lock(1434, $1)`, [gate]);
    let gated = true;
    try {
      const step = reapplyDeletions(accountPlan(fay), { apply: true });
      const waitingOnGate = async () =>
        (await q(`SELECT 1 FROM pg_locks WHERE locktype = 'advisory' AND classid = 1434 AND objid = $1 AND objsubid = 2 AND NOT granted`, [gate])).length > 0;
      for (let i = 0; !(await waitingOnGate()); i++) {
        if (i > 100) throw new Error('the scan never reached the gate');
        await new Promise((r) => setTimeout(r, 50));
      }

      // Mid-scan: both take the role lock, and finish. The deletion committed before the scan began.
      await within(changeOrgMemberAccess(email('home-owner'), gus, { role: 'admin' }, orgs.home));
      expect(await within(acceptOrgInvites(email('hal')))).toBe(1);
      expect((await q(`SELECT email FROM app.profiles WHERE id = $1`, [fay]))[0]).toEqual({ email: null });

      await q(`SELECT pg_advisory_unlock(1434, $1)`, [gate]);
      gated = false;
      expect((await step).map((o) => [o.result, o.failed])).toEqual([[expect.stringMatching(/^deleted the account/), undefined]]);
    } finally {
      if (gated) await q(`SELECT pg_advisory_unlock(1434, $1)`, [gate]);
      await q(`DROP TRIGGER reapply_gate_${run} ON app.audit_events`);
      await q(`DROP FUNCTION ${fn}()`);
      const [hal] = await q<{ id: string }>(`SELECT id FROM app.profiles WHERE email = $1`, [email('hal')]);
      if (hal) users.hal = hal.id;
    }
    expect((await q(`SELECT email, deleted_at IS NOT NULL AS deleted FROM app.profiles WHERE id = $1`, [fay]))[0]).toEqual({ email: null, deleted: true });
    expect(await q(`SELECT 1 FROM app.audit_events WHERE actor_email = $1`, [email('fay')])).toEqual([]);
    expect(await q(`SELECT role FROM app.org_memberships WHERE org_id = $1 AND profile_id = $2`, [orgs.home, gus])).toEqual([{ role: 'admin' }]);
    expect(await q(`SELECT m.role FROM app.org_memberships m JOIN app.profiles p ON p.id = m.profile_id WHERE m.org_id = $1 AND p.email = $2`, [orgs.home, email('hal')])).toEqual([
      { role: 'member' },
    ]);
  });

  it("fails an account's step when its writes fail, deleting nothing, and leaves the role lock free", async () => {
    const { ROLE_LOCK_KEY } = await import('@/lib/roles/bootstrap');
    const ivy = await homeMember('ivy');
    const fn = `app.reapply_write_fail_${run}`;
    await q(`CREATE FUNCTION ${fn}() RETURNS trigger LANGUAGE plpgsql AS $$ BEGIN RAISE EXCEPTION 'injected deletion write failure'; END $$`);
    await q(`CREATE TRIGGER reapply_write_fail_${run} BEFORE DELETE ON app.org_memberships FOR EACH ROW WHEN (OLD.profile_id = '${ivy}') EXECUTE FUNCTION ${fn}()`);
    try {
      const failed = await reapplyDeletions(accountPlan(ivy), { apply: true });
      expect(failed.map((o) => [o.result, o.failed])).toEqual([[expect.stringMatching(/^failed: .*/), true]]);
    } finally {
      await q(`DROP TRIGGER reapply_write_fail_${run} ON app.org_memberships`);
      await q(`DROP FUNCTION ${fn}()`);
    }
    expect((await q(`SELECT email, deleted_at IS NOT NULL AS deleted FROM app.profiles WHERE id = $1`, [ivy]))[0]).toEqual({ email: email('ivy'), deleted: false });
    // The role lock went with the rolled-back transaction: no idle pooled connection still holds it
    // (a later call on that same connection would take it again without waiting, hiding a leak).
    expect(
      await q(
        `SELECT 1 FROM pg_locks l JOIN pg_stat_activity a USING (pid)
          WHERE l.locktype = 'advisory' AND l.objsubid = 1 AND l.granted AND a.state = 'idle'
            AND l.classid::bigint = (hashtext($1)::bigint >> 32) & 4294967295 AND l.objid::bigint = hashtext($1)::bigint & 4294967295`,
        [ROLE_LOCK_KEY],
      ),
    ).toEqual([]);
  });
  it("holds the role lock until the deletion commits: the other owner can't be demoted, or delete their account, meanwhile", async () => {
    const { changeOrgMemberAccess } = await import('@/lib/roles/org-members');
    await org('shared', 'ada');
    const ada = users.ada;
    const [{ id: bo }] = await q<{ id: string }>(`INSERT INTO app.profiles (email, active_org_id) VALUES ($1, $2) RETURNING id`, [email('bo'), orgs.shared]);
    users.bo = bo;
    await q(`INSERT INTO app.org_memberships (org_id, profile_id, role) VALUES ($1, $2, 'owner')`, [orgs.shared, bo]);

    // The deletion stalls at its COMMIT, every write done but uncommitted, until the test lets it go: a
    // deferred trigger on its update of ada's profile runs only then, after the transaction's last statement.
    const gate = parseInt(run.slice(0, 7), 16) + 1;
    const fn = `app.reapply_owner_gate_${run}`;
    await q(`CREATE FUNCTION ${fn}() RETURNS trigger LANGUAGE plpgsql AS $$ BEGIN PERFORM pg_advisory_xact_lock(1434, ${gate}); RETURN NULL; END $$`);
    await q(
      `CREATE CONSTRAINT TRIGGER reapply_owner_gate_${run} AFTER UPDATE ON app.profiles DEFERRABLE INITIALLY DEFERRED FOR EACH ROW WHEN (NEW.id = '${ada}') EXECUTE FUNCTION ${fn}()`,
    );
    await q(`SELECT pg_advisory_lock(1434, $1)`, [gate]);
    let gated = true;
    try {
      const step = reapplyDeletions(accountPlan(ada), { apply: true });
      const waitingOnGate = async () =>
        (await q(`SELECT 1 FROM pg_locks WHERE locktype = 'advisory' AND classid = 1434 AND objid = $1 AND objsubid = 2 AND NOT granted`, [gate])).length > 0;
      for (let i = 0; !(await waitingOnGate()); i++) {
        if (i > 100) throw new Error('the deletion never reached the gate');
        await new Promise((r) => setTimeout(r, 50));
      }

      // Ada's own request, still in flight, demotes bo; bo deletes their account. Both checks would pass on
      // the committed rows (ada still an owner), so they must wait for the deletion to commit.
      const settled = (p: Promise<unknown>) => p.then(() => 'ok', (err: Error) => err.message);
      const pending = Symbol('pending');
      const stillPending = async (p: Promise<string>) => {
        await new Promise((r) => setTimeout(r, 500));
        return Promise.race([p, Promise.resolve(pending)]);
      };
      // The demotion alone first: only the role lock can hold it. Bo's deletion also waits on a row lock
      // (ada's content handed to bo locks bo's profile key) and, started first, would queue the demotion behind it.
      const demote = settled(changeOrgMemberAccess(email('ada'), bo, { role: 'member' }, orgs.shared));
      expect(await stillPending(demote)).toBe(pending);
      const leave = settled(deleteOwnAccount({ profileId: bo, email: email('bo'), confirmEmail: email('bo') }));
      expect(await stillPending(leave)).toBe(pending);

      await q(`SELECT pg_advisory_unlock(1434, $1)`, [gate]);
      gated = false;
      expect((await step).map((o) => [o.result, o.failed])).toEqual([[expect.stringMatching(/^deleted the account/), undefined]]);
      // Then both run on the committed deletion: ada is no member, bo the only owner.
      expect(await demote).toBe('Forbidden');
      expect(await leave).toMatch(/only owner of/);
    } finally {
      if (gated) await q(`SELECT pg_advisory_unlock(1434, $1)`, [gate]);
      await q(`DROP TRIGGER reapply_owner_gate_${run} ON app.profiles`);
      await q(`DROP FUNCTION ${fn}()`);
    }
    expect(
      await q(
        `SELECT m.profile_id FROM app.org_memberships m JOIN app.profiles p ON p.id = m.profile_id
          WHERE m.org_id = $1 AND m.role = 'owner' AND p.disabled_at IS NULL`,
        [orgs.shared],
      ),
    ).toEqual([{ profile_id: bo }]);
  });
});
