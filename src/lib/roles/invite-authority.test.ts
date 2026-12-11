import { PGlite } from '@electric-sql/pglite';
import { sql } from 'drizzle-orm';
import { PgDialect } from 'drizzle-orm/pg-core';
import { afterAll, beforeAll, beforeEach, describe, expect, it } from 'vitest';
import { orgInvites, SINGLE_ORG_ID } from '@/lib/db/schema';
import { inviteIssuerIsAdmin } from './invite-authority';

// Execute the correlated acceptance predicate in offline, in-memory Postgres,
// as in dashboard/postgres-sql.test.ts. No external database or credentials.
const ORG = '00000000-0000-0000-0000-0000000000b2';
const OTHER = '00000000-0000-0000-0000-0000000000c3';
let db: PGlite;

beforeAll(async () => {
  db = new PGlite();
  await db.waitReady;
  await db.exec(`
    CREATE SCHEMA app;
    CREATE TABLE app.profiles (id text, role text, disabled_at timestamptz, removed_at timestamptz);
    CREATE TABLE app.org_memberships (org_id uuid, profile_id text, role text);
    CREATE TABLE app.org_invites (id text, org_id uuid, invited_by text, role text);
  `);
}, 60_000);

afterAll(async () => {
  await db?.close();
});

beforeEach(async () => {
  await db.exec(`
    TRUNCATE app.profiles, app.org_memberships, app.org_invites;
    INSERT INTO app.profiles VALUES ('issuer', 'member', NULL, NULL);
  `);
  await db.query('INSERT INTO app.org_memberships VALUES ($1, $2, $3)', [ORG, 'issuer', 'admin']);
  await db.query('INSERT INTO app.org_invites VALUES ($1, $2, $3, $4)', ['invite', ORG, 'issuer', 'member']);
});

async function eligible() {
  const query = new PgDialect().sqlToQuery(sql`SELECT ${orgInvites.id} FROM ${orgInvites} WHERE ${inviteIssuerIsAdmin}`);
  return (await db.query(query.sql, query.params)).rows;
}

describe('invite issuer authority at acceptance', () => {
  it.each(['admin', 'owner'])('accepts an active %s in the invite’s org, regardless of deployment role', async (role) => {
    await db.query('UPDATE app.org_memberships SET role = $1', [role]);
    expect(await eligible()).toEqual([{ id: 'invite' }]);
  });

  it.each([
    ['demoted', "UPDATE app.org_memberships SET role = 'member'"],
    ['removed from the org', 'DELETE FROM app.org_memberships'],
    ['disabled', 'UPDATE app.profiles SET disabled_at = now()'],
    ['removed account', 'UPDATE app.profiles SET removed_at = now()'],
    ['deleted account', 'DELETE FROM app.profiles'],
    ['null issuer', 'UPDATE app.org_invites SET invited_by = NULL'],
    ['missing issuer', "UPDATE app.org_invites SET invited_by = 'missing'"],
  ])('refuses an invite whose issuer is %s', async (_name, mutation) => {
    await db.exec(mutation);
    expect(await eligible()).toEqual([]);
  });

  it('refuses an owner-role add whose issuer is now only an admin, and accepts it while still an owner', async () => {
    await db.exec("UPDATE app.org_invites SET role = 'owner'");
    expect(await eligible()).toEqual([]);
    await db.exec("UPDATE app.org_memberships SET role = 'owner'");
    expect(await eligible()).toEqual([{ id: 'invite' }]);
  });

  it('does not borrow authority from another org or the deployment role', async () => {
    await db.query('UPDATE app.org_memberships SET org_id = $1', [OTHER]);
    await db.exec("UPDATE app.profiles SET role = 'owner'");
    expect(await eligible()).toEqual([]);
  });

  it('does not borrow another profile’s membership', async () => {
    await db.exec("UPDATE app.org_memberships SET profile_id = 'someone-else'");
    expect(await eligible()).toEqual([]);
  });

  describe('deployment org', () => {
    beforeEach(async () => {
      await db.query('UPDATE app.org_invites SET org_id = $1', [SINGLE_ORG_ID]);
    });

    it.each(['admin', 'owner'])('accepts an active profile with role %s without a membership row', async (role) => {
      await db.exec('DELETE FROM app.org_memberships');
      await db.query('UPDATE app.profiles SET role = $1', [role]);
      expect(await eligible()).toEqual([{ id: 'invite' }]);
    });

    it('refuses a demoted profile even with an admin membership row', async () => {
      await db.query('UPDATE app.org_memberships SET org_id = $1', [SINGLE_ORG_ID]);
      expect(await eligible()).toEqual([]);
    });

    it('requires a deployment owner for an owner-role add, not an owner membership row', async () => {
      await db.exec("UPDATE app.org_invites SET role = 'owner'");
      await db.query('UPDATE app.org_memberships SET org_id = $1, role = $2', [SINGLE_ORG_ID, 'owner']);
      await db.exec("UPDATE app.profiles SET role = 'admin'");
      expect(await eligible()).toEqual([]);
      await db.exec("UPDATE app.profiles SET role = 'owner'");
      expect(await eligible()).toEqual([{ id: 'invite' }]);
    });

    it.each(['disabled_at', 'removed_at'])('refuses an owner with %s set', async (column) => {
      await db.exec(`UPDATE app.profiles SET role = 'owner', ${column} = now()`);
      expect(await eligible()).toEqual([]);
    });
  });
});
