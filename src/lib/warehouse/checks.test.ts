import { describe, it, expect } from 'vitest';
import { bigqueryAdapter } from './adapters/bigquery';
import { clickhouseAdapter } from './adapters/clickhouse';
import { postgresAdapter, type PostgresSettings } from './adapters/postgres';
import { beforeDeadline, CheckList, connectionHostProblem, DeadlineError, filterTables, redactSecrets } from './checks';
import type { TableInfo } from './types';

describe('connectionHostProblem', () => {
  const pg = (host: string) => ({ host }) as PostgresSettings;

  it('refuses internal hosts for every org and private ones by the policy, at save time', () => {
    expect(connectionHostProblem(postgresAdapter, pg('169.254.169.254'), { allowPrivate: true })).toMatch(/cloud metadata/);
    expect(connectionHostProblem(postgresAdapter, pg('metadata.google.internal'), { allowPrivate: true })).toMatch(/cloud metadata/);
    expect(connectionHostProblem(postgresAdapter, pg('10.0.0.5'), { allowPrivate: false })).toMatch(/private network/);
    expect(connectionHostProblem(postgresAdapter, pg('10.0.0.5'), { allowPrivate: true })).toBeNull();
    expect(connectionHostProblem(postgresAdapter, pg('db.example.com'), { allowPrivate: false })).toBeNull();
  });

  it('reads the host from a URL setting, and has nothing to check for a fixed endpoint', () => {
    const ch = { url: 'http://0x7f.1:8123' } as Parameters<typeof clickhouseAdapter.host>[0];
    expect(connectionHostProblem(clickhouseAdapter, ch, { allowPrivate: true })).toMatch(/^"127\.0\.0\.1" is a loopback/);
    expect(connectionHostProblem(bigqueryAdapter, {} as Parameters<typeof bigqueryAdapter.host>[0], { allowPrivate: false })).toBeNull();
  });
});

describe('CheckList', () => {
  const order = [
    { id: 'connect', label: 'Sign in' },
    { id: 'query', label: 'Run a query' },
    { id: 'readOnly', label: 'Read-only' },
  ];

  it('reports checks in order, unset ones as not checked', () => {
    const list = new CheckList(order);
    list.set('connect', 'pass', 'Signed in.');
    list.set('query', 'fail', 'SELECT 1 failed.', { fix: 'GRANT USAGE ...', notes: [] });
    expect(list.firstUnset()).toBe('readOnly');
    expect(list.result()).toEqual({
      ok: false,
      checks: [
        { id: 'connect', label: 'Sign in', status: 'pass', message: 'Signed in.' },
        { id: 'query', label: 'Run a query', status: 'fail', message: 'SELECT 1 failed.', fix: 'GRANT USAGE ...' },
        { id: 'readOnly', label: 'Read-only', status: 'unknown', message: 'Not checked: an earlier step failed.' },
      ],
    });
  });

  it("doesn't fail the test on 'unknown', and rejects unknown ids", () => {
    const list = new CheckList(order);
    list.set('connect', 'pass', 'ok');
    list.set('query', 'pass', 'ok');
    list.set('readOnly', 'unknown', "Couldn't tell.");
    expect(list.result().ok).toBe(true);
    expect(() => list.set('nope', 'pass', 'x')).toThrow(/Unknown check/);
  });
});

describe('beforeDeadline', () => {
  it('rejects with a DeadlineError once the deadline passes', async () => {
    await expect(beforeDeadline(new Promise(() => {}), Date.now() + 10)).rejects.toBeInstanceOf(DeadlineError);
    await expect(beforeDeadline(Promise.resolve(1), Date.now() + 1000)).resolves.toBe(1);
  });
});

describe('redactSecrets', () => {
  it('removes every secret from a message', () => {
    expect(redactSecrets('password hunter22 rejected for hunter22', ['hunter22', undefined])).toBe('password [redacted] rejected for [redacted]');
  });

  it('redacts a secret that contains another whole, whatever the order given', () => {
    expect(redactSecrets('pw=abcd token=abcdefgh', ['abcd', 'abcdefgh'])).toBe('pw=[redacted] token=[redacted]');
  });

  it('redacts short secrets too, and ignores empty ones', () => {
    expect(redactSecrets('password abc failed', ['abc', ''])).toBe('password [redacted] failed');
  });
});

describe('filterTables', () => {
  const tables: TableInfo[] = [
    { schema: 'marts', name: 'fct_orders', kind: 'TABLE', description: 'One row per order. Use for: revenue.' },
    { schema: 'marts', name: 'dim_customers', kind: 'TABLE', description: null },
  ];

  it('matches the name as a LIKE pattern, or the description by substring', () => {
    expect(filterTables(tables, 'fct_%').map((t) => t.name)).toEqual(['fct_orders']);
    expect(filterTables(tables, '%revenue%').map((t) => t.name)).toEqual(['fct_orders']);
    expect(filterTables(tables, 'DIM_CUSTOMERS').map((t) => t.name)).toEqual(['dim_customers']);
    expect(filterTables(tables, undefined)).toHaveLength(2);
  });
});
