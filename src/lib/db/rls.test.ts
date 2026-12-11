import { AsyncLocalStorage } from 'node:async_hooks';
import { describe, expect, it } from 'vitest';
import { orgSettingSql, scopeClient } from './rls';
import { bindOrg, currentOrg, openRequestOrgScope, rlsMode, runCrossOrg, runInOrgScope, runWithOrg } from './org-context';

const ORG_A = '0a000000-0000-4000-8000-00000000000a';
const ORG_B = '0b000000-0000-4000-8000-00000000000b';
const SET_A = orgSettingSql({ orgId: ORG_A });
const SET_B = orgSettingSql({ orgId: ORG_B });
const SET_CROSS = orgSettingSql({ crossOrg: 'test' });

/** A client that records what it is sent, as the text of each query. */
function fakeClient(fail?: (text: string) => boolean) {
  const sent: string[] = [];
  const client = {
    query(config: unknown, _values?: unknown) {
      const text = typeof config === 'string' ? config : (config as { text: string }).text;
      sent.push(text);
      if (fail?.(text)) return Promise.reject(new Error(`failed: ${text}`));
      return Promise.resolve(text.includes(';') ? [{ rows: ['first'] }, { rows: ['second'] }] : { rows: [text] });
    },
  };
  return { client: scopeClient(client), sent };
}

describe('org context', () => {
  it('scopes to an org, across orgs, or nothing', async () => {
    expect(currentOrg()).toBeNull();
    expect(await runWithOrg(ORG_A, () => currentOrg())).toEqual({ orgId: ORG_A });
    expect(await runCrossOrg('sweep', () => currentOrg())).toEqual({ crossOrg: 'sweep' });
    expect(await runWithOrg(ORG_A, () => runCrossOrg('nested', () => currentOrg()))).toEqual({ crossOrg: 'nested' });
  });

  it('runs a lazy thenable inside the scope', async () => {
    const lazy = { then: (resolve: (value: unknown) => void) => resolve(currentOrg()) };
    expect(await runWithOrg(ORG_A, () => lazy as PromiseLike<unknown>)).toEqual({ orgId: ORG_A });
  });

  it('binds an open scope once, and leaves a fixed one alone', async () => {
    expect(await runInOrgScope(async () => {
      const before = currentOrg();
      await Promise.resolve();
      bindOrg(ORG_A);
      return [before, currentOrg()];
    })).toEqual([null, { orgId: ORG_A }]);
    expect(await runWithOrg(ORG_A, () => (bindOrg(ORG_B), currentOrg()))).toEqual({ orgId: ORG_A });
  });

  it('opens a request scope the caller inherits, only under enforce', async () => {
    async function resolve(orgId: string) {
      openRequestOrgScope();
      await new Promise((r) => setTimeout(r, 1));
      bindOrg(orgId);
      return orgId;
    }
    async function handler(orgId: string) {
      await resolve(orgId);
      return currentOrg();
    }
    // A fresh async context per handler, as each request has.
    const inFreshContext = <T>(fn: () => Promise<T>) => new Promise<T>((r) => setImmediate(() => r(fn())));

    expect(await inFreshContext(() => handler(ORG_A))).toBeNull();
    process.env.DB_RLS = 'enforce';
    try {
      const [a, b] = await Promise.all([inFreshContext(() => handler(ORG_A)), inFreshContext(() => handler(ORG_B))]);
      expect([a, b]).toEqual([{ orgId: ORG_A }, { orgId: ORG_B }]);
    } finally {
      delete process.env.DB_RLS;
    }
  });

  it('in a Next.js request, binds the org to the request even when a helper resolves it after an await', async () => {
    // Stands in for Next's per-request work store, registered as Next does.
    const key = Symbol.for('@next/work-async-storage@test');
    const nextStorage = new AsyncLocalStorage<object>();
    (globalThis as unknown as Record<symbol, unknown>)[key] = nextStorage;
    async function requireUser(orgId: string) {
      await new Promise((r) => setTimeout(r, 1)); // e.g. await auth()
      openRequestOrgScope();
      await Promise.resolve();
      bindOrg(orgId);
    }
    async function handler(orgId: string) {
      await requireUser(orgId);
      return currentOrg();
    }
    process.env.DB_RLS = 'enforce';
    try {
      const [a, b] = await Promise.all([
        nextStorage.run({}, () => handler(ORG_A)),
        nextStorage.run({}, () => handler(ORG_B)),
      ]);
      expect([a, b]).toEqual([{ orgId: ORG_A }, { orgId: ORG_B }]);
      // Our own scopes still win inside the request.
      expect(await nextStorage.run({}, async () => (await requireUser(ORG_A), runCrossOrg('sweep', () => currentOrg())))).toEqual({ crossOrg: 'sweep' });
    } finally {
      delete process.env.DB_RLS;
      delete (globalThis as unknown as Record<symbol, unknown>)[key];
    }
  });

  it('reads DB_RLS strictly', () => {
    expect(rlsMode({})).toBe('off');
    expect(rlsMode({ DB_RLS: '' })).toBe('off');
    expect(rlsMode({ DB_RLS: 'enforce' })).toBe('enforce');
    expect(() => rlsMode({ DB_RLS: 'on' })).toThrow(/DB_RLS/);
  });
});

describe('scopeClient', () => {
  it('sends a query unchanged when nothing set a scope', async () => {
    const { client, sent } = fakeClient();
    await client.query('SELECT 1');
    await client.query('BEGIN');
    await client.query('SELECT 2');
    await client.query('COMMIT');
    expect(sent).toEqual(['SELECT 1', 'BEGIN', 'SELECT 2', 'COMMIT']);
  });

  it('wraps a statement outside a transaction in one carrying the org', async () => {
    const { client, sent } = fakeClient();
    const result = await runWithOrg(ORG_A, () => client.query({ text: 'SELECT 1' }));
    expect(result).toEqual({ rows: ['SELECT 1'] });
    expect(sent).toEqual([`BEGIN; ${SET_A}`, 'SELECT 1', 'COMMIT']);
  });

  it('rolls the wrapping transaction back when the statement fails', async () => {
    const { client, sent } = fakeClient((text) => text === 'BAD');
    await expect(runWithOrg(ORG_A, () => client.query('BAD'))).rejects.toThrow('failed: BAD');
    expect(sent).toEqual([`BEGIN; ${SET_A}`, 'BAD', 'ROLLBACK']);
  });

  it('sets the org in the round trip of BEGIN and returns BEGIN\'s own result', async () => {
    const { client, sent } = fakeClient();
    await runWithOrg(ORG_A, async () => {
      expect(await client.query({ name: undefined, text: 'begin', types: {} }, [])).toEqual({ rows: ['first'] });
      await client.query('SELECT 1');
      await client.query('savepoint sp1');
      await client.query('rollback to savepoint sp1');
      await client.query('SELECT 2');
      await client.query('commit');
    });
    // ROLLBACK TO undoes any set_config since the savepoint: the next statement sets it again.
    expect(sent).toEqual([`begin; ${SET_A}`, 'SELECT 1', 'savepoint sp1', 'rollback to savepoint sp1', SET_A, 'SELECT 2', 'commit']);
  });

  it('re-scopes an open transaction when the scope changes inside it', async () => {
    const { client, sent } = fakeClient();
    await runWithOrg(ORG_A, async () => {
      await client.query('BEGIN');
      await runCrossOrg('lookup', () => client.query('SELECT across'));
      await client.query('SELECT mine');
      await runWithOrg(ORG_B, () => client.query('SELECT b'));
      await client.query('COMMIT');
    });
    expect(sent).toEqual([`BEGIN; ${SET_A}`, SET_CROSS, 'SELECT across', SET_A, 'SELECT mine', SET_B, 'SELECT b', 'COMMIT']);
  });

  it('runs concurrent calls one at a time, each with the scope it was called in', async () => {
    const { client, sent } = fakeClient();
    await runWithOrg(ORG_A, async () => {
      await client.query('BEGIN');
      await Promise.all([runCrossOrg('lookup', () => client.query('SELECT across')), client.query('SELECT mine')]);
      await client.query('COMMIT');
    });
    expect(sent).toEqual([`BEGIN; ${SET_A}`, SET_CROSS, 'SELECT across', SET_A, 'SELECT mine', 'COMMIT']);
  });

  it('forgets transaction state on the next checkout', async () => {
    const { client, sent } = fakeClient();
    await client.query('BEGIN');
    scopeClient(client); // checked out again: a BEGIN left open was ended by its release
    await runWithOrg(ORG_A, () => client.query('SELECT 1'));
    expect(sent).toEqual(['BEGIN', `BEGIN; ${SET_A}`, 'SELECT 1', 'COMMIT']);
  });

  it('answers the callback form, as pool.query uses it', async () => {
    const { client } = fakeClient();
    const result = await runWithOrg(ORG_A, () => new Promise((resolve, reject) => {
      (client.query as unknown as (text: string, values: unknown[], cb: (err?: Error, res?: unknown) => void) => void)(
        'SELECT 1', [], (err, res) => (err ? reject(err) : resolve(res)),
      );
    }));
    expect(result).toEqual({ rows: ['SELECT 1'] });
  });

  it('refuses an org id that is not a uuid', () => {
    expect(() => orgSettingSql({ orgId: "x'; DROP TABLE app.runs; --" })).toThrow(/Not an org id/);
  });
});
