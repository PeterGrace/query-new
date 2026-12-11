import { describe, expect, it, vi } from 'vitest';
import type snowflake from 'snowflake-sdk';
import type { WarehouseSection } from '@/lib/org-config/warehouse';
import type { DecryptedCredentials } from '@/types';
import type { QueryDeadline } from '@/lib/warehouse/deadlines';
import { QueryTimeoutError } from '@/lib/warehouse/errors';
import { WarehouseConnectionError } from './resolve';
import { defaultConnectionTestDeps, testWarehouseConnection, type ConnectionTestDeps, type ConnectionTestResult } from './test-connection';

const ORG = 'org-a';
const TOKEN = 'pat-very-secret-token-value';

const SECTION: WarehouseSection = {
  type: 'snowflake',
  account: 'acme-xy12345',
  username: 'SVC_QUERY',
  warehouse: 'ANALYTICS_WH',
  database: 'ANALYTICS',
  schema: 'MARTS',
  role: 'QUERY_READER',
  auth: { mode: 'pat', secretRef: 'secret:sf-token' },
  runAs: 'service',
};

const CREDENTIALS: DecryptedCredentials = { account: SECTION.account, username: SECTION.username, token: TOKEN };

type Row = Record<string, unknown>;
type Answer = Row[] | Error | 'hang' | (() => Promise<Row[]>);

const SESSION_ROW: Row = {
  OK: 1,
  ROLE: 'QUERY_READER',
  WAREHOUSE: 'ANALYTICS_WH',
  DATABASE: 'ANALYTICS',
  SCHEMA: 'MARTS',
  SECONDARY_ROLES: '{"roles":"","value":""}',
};

/** Answers for a healthy read-only setup; tests override entries. */
function answers(overrides: Record<string, Answer> = {}): Record<string, Answer> {
  return {
    'SELECT 1': [SESSION_ROW],
    'SHOW WAREHOUSES': [{ name: 'ANALYTICS_WH', state: 'STARTED', auto_resume: 'true' }],
    'SHOW TERSE SCHEMAS': [{ name: 'MARTS' }, { name: 'SALES' }],
    'SHOW GRANTS TO ROLE "QUERY_READER"': [
      { privilege: 'USAGE', granted_on: 'WAREHOUSE', name: 'ANALYTICS_WH' },
      { privilege: 'OPERATE', granted_on: 'WAREHOUSE', name: 'ANALYTICS_WH' },
      { privilege: 'USAGE', granted_on: 'DATABASE', name: 'ANALYTICS' },
      { privilege: 'SELECT', granted_on: 'TABLE', name: 'ANALYTICS.MARTS.ORDERS' },
      { privilege: 'USAGE', granted_on: 'ROLE', name: 'BASE_READER' },
    ],
    'SHOW GRANTS TO ROLE "BASE_READER"': [{ privilege: 'SELECT', granted_on: 'VIEW', name: 'ANALYTICS.MARTS.V' }],
    'SHOW GRANTS TO ROLE "PUBLIC"': [],
    ...overrides,
  };
}

const PUBLIC_DEFAULTS: Row[] = [
  ...[
    'BIND SERVICE ENDPOINT',
    'EXECUTE AGENT TASK',
    'MANAGE ACCESS ON CHART ARTIFACTS',
    'MANAGE ACCESS ON DASHBOARD ARTIFACTS',
    'MANAGE ACCESS ON FILE ARTIFACTS',
    'MANAGE ACCESS ON REPORT ARTIFACTS',
    'MANAGE ACCESS ON THREAD ARTIFACTS',
    'MANAGE ARTIFACT PUBLICATION',
    'USE AI FUNCTIONS',
    'VIEW LINEAGE',
  ].map((privilege) => ({ privilege, granted_on: 'ACCOUNT', name: 'EXAMPLE' })),
  { privilege: 'USAGE', granted_on: 'AI_GATEWAY', name: 'SNOWFLAKE.CORTEX.GATEWAY' },
];

const DATABASE_ROLE_GRANTS: Row[] = [
  { privilege: 'USAGE', granted_on: 'DATABASE', name: 'SNOWFLAKE' },
  { privilege: 'USAGE', granted_on: 'FUNCTION', name: 'SNOWFLAKE.ALERT.F()' },
  { privilege: 'USAGE', granted_on: 'SCHEMA', name: 'SNOWFLAKE.ALERT' },
  { privilege: 'APPLY', granted_on: 'TAG', name: 'SNOWFLAKE.ALERT.PRODUCT_CATEGORY' },
];

/** n grants of privilege on granted_on, named name(i). */
function many(n: number, privilege: string, grantedOn: string, name = (i: number) => `OBJ_${grantedOn}_${i}`): Row[] {
  return Array.from({ length: n }, (_, i) => ({ privilege, granted_on: grantedOn, name: name(i) }));
}

/** A realistic production-shaped role tree (SHOW GRANTS counts per privilege and object kind). */
function realisticAnswers(): Record<string, Answer> {
  const dbRole = (i: number) => (i === 0 ? 'SNOWFLAKE.ALERT_VIEWER' : `SNOWFLAKE.DB_ROLE_${i}`);
  const table = answers({
    'SELECT 1': [{ ...SESSION_ROW, ROLE: 'QUERY_AGENT' }],
    'SHOW GRANTS TO ROLE "QUERY_AGENT"': [
      { privilege: 'APPLY', granted_on: 'TAG', name: 'SNOWFLAKE.ALERT.PRODUCT_CATEGORY' },
      { privilege: 'APPLY', granted_on: 'TAG', name: 'SNOWFLAKE.ALERT.SUBCATEGORY' },
      { privilege: 'APPLY', granted_on: 'TAG', name: 'SNOWFLAKE.CORE.CERTIFICATION_STATUS' },
      ...many(7, 'INSTANTIATE', 'CLASS'),
      ...many(2, 'MONITOR', 'WAREHOUSE'),
      ...many(2, 'OPERATE', 'WAREHOUSE'),
      ...many(2, 'READ', 'IMAGE_REPOSITORY'),
      { privilege: 'READ', granted_on: 'ARTIFACT_REPOSITORY', name: 'SNOWFLAKE.SNOWPARK.PYPI_SHARED_REPOSITORY' },
      ...many(84, 'REFERENCE_USAGE', 'DATABASE'),
      ...many(273, 'SELECT', 'VIEW'),
      ...many(8, 'USAGE', 'CLASS'),
      ...many(1, 'USAGE', 'DATABASE'),
      ...many(43, 'USAGE', 'DATABASE_ROLE', dbRole),
      ...many(406, 'USAGE', 'FUNCTION'),
      ...many(23, 'USAGE', 'PROCEDURE'),
      { privilege: 'USAGE', granted_on: 'ROLE', name: 'PROD_READER' },
      ...many(19, 'USAGE', 'SCHEMA'),
      ...many(2, 'USAGE', 'WAREHOUSE'),
    ],
    'SHOW GRANTS TO ROLE "PUBLIC"': [
      ...PUBLIC_DEFAULTS,
      ...many(3, 'SELECT', 'TABLE'),
      ...many(29, 'SELECT', 'VIEW'),
      { privilege: 'USAGE', granted_on: 'APPLICATION_ROLE', name: 'SNOWFLAKE."CORTEX-MODEL-ROLE-ALL"' },
      { privilege: 'USAGE', granted_on: 'APPLICATION_ROLE', name: 'SNOWFLAKE.APP_VIEWER' },
      ...many(1, 'USAGE', 'DATABASE'),
      // Ten the role already has, two more.
      ...many(12, 'USAGE', 'DATABASE_ROLE', (i) => dbRole(i + 33)),
      ...many(43, 'USAGE', 'FUNCTION'),
      { privilege: 'USAGE', granted_on: 'ROLE', name: 'REPORTING' },
      { privilege: 'USAGE', granted_on: 'ROLE', name: 'SNOWFLAKE_LEARNING_ROLE' },
      ...many(1, 'USAGE', 'SCHEMA'),
      ...many(1, 'USAGE', 'WAREHOUSE'),
    ],
    'SHOW GRANTS TO APPLICATION ROLE SNOWFLAKE."CORTEX-MODEL-ROLE-ALL"': [
      { privilege: 'USAGE', granted_on: 'MODEL', name: 'SNOWFLAKE.MODELS.M' },
      { privilege: 'USAGE', granted_on: 'INSTANCE_ROLE', name: 'SNOWFLAKE.LOCAL.PERFORMANCE_EXPLORER.USER' },
    ],
    'SHOW GRANTS TO APPLICATION ROLE SNOWFLAKE.APP_VIEWER': [],
    'SHOW GRANTS TO ROLE "REPORTING"': [
      { privilege: 'APPLYBUDGET', granted_on: 'WAREHOUSE', name: 'REPORTING_WH' },
      { privilege: 'CREATE AGENT', granted_on: 'SCHEMA', name: 'SNOWFLAKE_INTELLIGENCE.AGENTS' },
      { privilege: 'MODIFY', granted_on: 'WAREHOUSE', name: 'REPORTING_WH' },
      { privilege: 'MONITOR', granted_on: 'WAREHOUSE', name: 'REPORTING_WH' },
      { privilege: 'OPERATE', granted_on: 'WAREHOUSE', name: 'REPORTING_WH' },
      { privilege: 'USAGE', granted_on: 'WAREHOUSE', name: 'REPORTING_WH' },
      ...many(7, 'REFERENCES', 'SEMANTIC_VIEW'),
      ...many(7, 'SELECT', 'SEMANTIC_VIEW'),
      { privilege: 'USAGE', granted_on: 'CORTEX_AGENT', name: 'SNOWFLAKE_INTELLIGENCE.AGENTS.A' },
      { privilege: 'USAGE', granted_on: 'DATABASE', name: 'SNOWFLAKE_INTELLIGENCE' },
      { privilege: 'USAGE', granted_on: 'ROLE', name: 'PROD_READER' },
      { privilege: 'USAGE', granted_on: 'SCHEMA', name: 'SNOWFLAKE_INTELLIGENCE.AGENTS' },
    ],
    'SHOW GRANTS TO ROLE "SNOWFLAKE_LEARNING_ROLE"': [
      { privilege: 'CREATE SCHEMA', granted_on: 'DATABASE', name: 'SNOWFLAKE_LEARNING_DB' },
      { privilege: 'USAGE', granted_on: 'DATABASE', name: 'SNOWFLAKE_LEARNING_DB' },
    ],
    'SHOW GRANTS TO ROLE "PROD_READER"': [
      ...many(1, 'MONITOR', 'WAREHOUSE'),
      ...many(1, 'OPERATE', 'WAREHOUSE'),
      ...many(1, 'USAGE', 'WAREHOUSE'),
      ...many(330, 'SELECT', 'TABLE'),
      ...many(336, 'SELECT', 'VIEW'),
      ...many(2, 'USAGE', 'DATABASE'),
      ...many(8, 'USAGE', 'FUNCTION'),
      ...many(45, 'USAGE', 'SCHEMA'),
    ],
  });
  for (let i = 0; i < 45; i++) table[`SHOW GRANTS TO DATABASE ROLE ${dbRole(i)}`] = DATABASE_ROLE_GRANTS;
  return table;
}

const FAKE_CONNECTION = { id: 'conn' } as unknown as snowflake.Connection;

function deps(
  opts: {
    answers?: Record<string, Answer>;
    connect?: () => Promise<snowflake.Connection>;
    resolve?: () => Promise<DecryptedCredentials | null>;
    timeoutMs?: number;
    readOnlyTimeoutMs?: number;
  } = {},
) {
  const table = opts.answers ?? answers();
  const queries: string[] = [];
  const d = {
    resolveCredentials: vi.fn(opts.resolve ?? (async () => CREDENTIALS)),
    connect: vi.fn(opts.connect ?? (async () => FAKE_CONNECTION)),
    query: vi.fn(async (_conn: snowflake.Connection, sql: string, _deadline: QueryDeadline) => {
      queries.push(sql);
      const key = Object.keys(table).find((k) => sql === k || sql.startsWith(k + ' ') || (k === 'SELECT 1' && sql.startsWith('SELECT 1 ')));
      const answer = key === undefined ? new Error(`unexpected query: ${sql}`) : table[key];
      if (answer === 'hang') return new Promise<Row[]>(() => {});
      if (typeof answer === 'function') return answer();
      if (answer instanceof Error) throw answer;
      return answer;
    }),
    destroy: vi.fn(async () => {}),
    timeoutMs: opts.timeoutMs ?? 5_000,
    readOnlyTimeoutMs: opts.readOnlyTimeoutMs ?? 5_000,
  } satisfies ConnectionTestDeps;
  return { deps: d, queries };
}

function byId(result: ConnectionTestResult) {
  return Object.fromEntries(result.checks.map((c) => [c.id, c]));
}

function sdkError(code: number | string, message: string) {
  return new Error(`Failed to connect to Snowflake: ${message}`, { cause: Object.assign(new Error(message), { code }) });
}

describe('testWarehouseConnection', () => {
  it('passes every check for a read-only role and closes the connection', async () => {
    const { deps: d, queries } = deps();
    const result = await testWarehouseConnection(SECTION, ORG, d);
    expect(result.ok).toBe(true);
    expect(result.checks.map((c) => [c.id, c.status])).toEqual([
      ['credentials', 'pass'],
      ['connect', 'pass'],
      ['query', 'pass'],
      ['warehouse', 'pass'],
      ['database', 'pass'],
      ['schemas', 'pass'],
      ['readOnly', 'pass'],
    ]);
    const checks = byId(result);
    expect(checks.connect.message).toBe('Signed in to acme-xy12345 as SVC_QUERY with role QUERY_READER.');
    expect(checks.database.message).toBe('ANALYTICS.MARTS is visible.');
    expect(checks.schemas.message).toBe('SHOW SCHEMAS lists 2 schemas in ANALYTICS.');
    expect(d.resolveCredentials).toHaveBeenCalledWith(SECTION, ORG);
    expect(d.destroy).toHaveBeenCalledWith(FAKE_CONNECTION);
    // Inherited roles and PUBLIC are walked; nothing is written.
    expect(queries).toContain('SHOW GRANTS TO ROLE "BASE_READER"');
    expect(queries).toContain('SHOW GRANTS TO ROLE "PUBLIC"');
    expect(queries.some((q) => /\b(INSERT|UPDATE|DELETE|CREATE|DROP|ALTER|GRANT)\b/i.test(q.replace(/^SHOW GRANTS/, '')))).toBe(false);
  });

  it('fails on the secret without trying to log in, naming the reference only', async () => {
    const { deps: d } = deps({
      resolve: async () => {
        throw new WarehouseConnectionError('Warehouse connection: Secret reference "secret:sf-token": no org secret named "sf-token"');
      },
    });
    const result = await testWarehouseConnection(SECTION, ORG, d);
    expect(result.ok).toBe(false);
    expect(byId(result).credentials).toMatchObject({ status: 'fail', message: 'Secret reference "secret:sf-token": no org secret named "sf-token"' });
    expect(result.checks.slice(1).every((c) => c.status === 'unknown')).toBe(true);
    expect(d.connect).not.toHaveBeenCalled();
  });

  it('does not pass on the text of an unexpected secret-store error', async () => {
    const { deps: d } = deps({ resolve: async () => { throw new Error(`decrypt failed for ${TOKEN}`); } });
    const result = await testWarehouseConnection(SECTION, ORG, d);
    expect(byId(result).credentials.message).toBe('The secret "secret:sf-token" could not be read.');
  });

  it.each([
    [390100, 'Incorrect username or password was specified.', 'Authentication failed: Snowflake rejected the token for user "SVC_QUERY".'],
    [390144, 'JWT token is invalid.', 'Key-pair authentication failed'],
    [390189, "Role 'QUERY_READER' specified in the connect string does not exist or not authorized.", 'Role "QUERY_READER" doesn\'t exist or isn\'t granted to user "SVC_QUERY".'],
    [390422, 'IP 1.2.3.4 is not allowed to access Snowflake.', "network policy doesn't allow"],
    [401001, 'Network error. Could not reach Snowflake.', 'Couldn\'t reach Snowflake account "acme-xy12345"'],
    ['401002', 'Request to Snowflake failed.', 'the account identifier is probably wrong'],
  ])('explains login error %s in plain words', async (code, sdkMessage, expected) => {
    const { deps: d } = deps({ connect: async () => { throw sdkError(code, sdkMessage); } });
    const result = await testWarehouseConnection(SECTION, ORG, d);
    expect(result.ok).toBe(false);
    expect(byId(result).connect.status).toBe('fail');
    expect(byId(result).connect.message).toContain(expected);
    expect(byId(result).query.status).toBe('unknown');
  });

  it('passes on an unrecognised login error with any secret value redacted', async () => {
    const { deps: d } = deps({ connect: async () => { throw sdkError(999999, `odd failure near ${TOKEN}`); } });
    const message = byId(await testWarehouseConnection(SECTION, ORG, d)).connect.message;
    expect(message).toBe('Could not sign in: odd failure near [redacted]');
  });

  it('gives up on a login that does not answer, and closes it if it completes later', async () => {
    let finish!: (c: snowflake.Connection) => void;
    const { deps: d } = deps({ connect: () => new Promise((resolve) => { finish = resolve; }), timeoutMs: 20 });
    const result = await testWarehouseConnection(SECTION, ORG, d);
    expect(byId(result).connect).toMatchObject({ status: 'fail' });
    expect(byId(result).connect.message).toContain('No answer from Snowflake within 0s');
    expect(d.destroy).not.toHaveBeenCalled();
    finish(FAKE_CONNECTION);
    await vi.waitFor(() => expect(d.destroy).toHaveBeenCalledWith(FAKE_CONNECTION));
  });

  it('stops at the deadline mid-test, fails that step and still closes the connection', async () => {
    const { deps: d } = deps({ answers: answers({ 'SHOW TERSE SCHEMAS': 'hang' }), timeoutMs: 50 });
    vi.useFakeTimers();
    try {
      let result: ConnectionTestResult | undefined;
      void testWarehouseConnection(SECTION, ORG, d).then((r) => (result = r));
      await vi.advanceTimersByTimeAsync(49);
      expect(result).toBeUndefined();
      await vi.advanceTimersByTimeAsync(1);
      const checks = byId(result!);
      expect(checks.database.status).toBe('pass');
      expect(checks.schemas).toMatchObject({ status: 'fail', message: 'Timed out: the test stops after 0s.' });
      expect(checks.readOnly.status).toBe('unknown');
      expect(d.destroy).toHaveBeenCalledWith(FAKE_CONNECTION);
    } finally {
      vi.useRealTimers();
    }
  });

  it("gives each probe what's left of the test, and each grant lookup what's left of the read-only check", async () => {
    const usual = answers();
    const after = (ms: number, sql: string) => () => new Promise<Row[]>((resolve) => setTimeout(() => resolve(usual[sql] as Row[]), ms));
    const table = answers({
      'SHOW WAREHOUSES': after(300, 'SHOW WAREHOUSES'),
      'SHOW TERSE SCHEMAS': after(200, 'SHOW TERSE SCHEMAS'),
      'SHOW GRANTS TO ROLE "QUERY_READER"': after(400, 'SHOW GRANTS TO ROLE "QUERY_READER"'),
    });
    const { deps: d } = deps({ answers: table, timeoutMs: 5_000, readOnlyTimeoutMs: 9_000 });
    vi.useFakeTimers();
    try {
      const running = testWarehouseConnection(SECTION, ORG, d);
      await vi.advanceTimersByTimeAsync(900);
      await running;
    } finally {
      vi.useRealTimers();
    }
    const deadlines = new Map(d.query.mock.calls.map(([, sql, deadline]) => [sql.split(' ').slice(0, 3).join(' '), deadline?.timeoutMs]));
    // SHOW WAREHOUSES took 300ms and SHOW SCHEMAS 200ms: the probes after them got what was left of 5s; the grant lookups share their own 9s.
    expect(Object.fromEntries(['SELECT 1 AS', 'SHOW WAREHOUSES LIKE', 'SHOW TERSE SCHEMAS', 'SHOW GRANTS TO'].map((probe) => [probe, deadlines.get(probe)]))).toEqual({
      'SELECT 1 AS': 5_000,
      'SHOW WAREHOUSES LIKE': 5_000,
      'SHOW TERSE SCHEMAS': 4_700,
      'SHOW GRANTS TO': 8_600,
    });
    // QUERY_READER's lookup took 400ms: BASE_READER, read after it, got what was left of the 9s.
    expect(Object.fromEntries(d.query.mock.calls.filter(([, sql]) => sql.startsWith('SHOW GRANTS')).map(([, sql, deadline]) => [sql, deadline?.timeoutMs]))).toEqual({
      'SHOW GRANTS TO ROLE "QUERY_READER"': 9_000,
      'SHOW GRANTS TO ROLE "PUBLIC"': 9_000,
      'SHOW GRANTS TO ROLE "BASE_READER"': 8_600,
    });
  });

  it('reports a probe its statement deadline stopped as timed out', async () => {
    const { deps: d } = deps({ answers: answers({ 'SHOW WAREHOUSES': () => Promise.reject(new QueryTimeoutError('timeout', 5_000)) }) });
    const checks = byId(await testWarehouseConnection(SECTION, ORG, d));
    expect(checks.warehouse).toMatchObject({ status: 'fail', message: 'Timed out: the test stops after 5s.' });
    expect(checks.database.status).toBe('unknown');
  });

  it("cancels a probe the test's own timer stopped first, before closing the connection", async () => {
    const order: string[] = [];
    const { deps: d } = deps({ answers: answers({ 'SELECT 1': 'hang' }), timeoutMs: 50 });
    const query = d.query.getMockImplementation()!;
    d.query.mockImplementation(async (conn, sql, deadline) => {
      deadline.signal?.addEventListener('abort', () => order.push(`abort ${sql.slice(0, 8)}`));
      return query(conn, sql, deadline);
    });
    d.destroy.mockImplementation(async () => {
      order.push('destroy');
    });
    expect(byId(await testWarehouseConnection(SECTION, ORG, d)).query.status).toBe('fail');
    expect(order).toEqual(['abort SELECT 1', 'destroy']);
  });

  it('cancels a grant lookup the read-only deadline stopped, before closing the connection', async () => {
    const order: string[] = [];
    const { deps: d } = deps({ answers: answers({ 'SHOW GRANTS TO ROLE "BASE_READER"': 'hang' }), readOnlyTimeoutMs: 50 });
    const query = d.query.getMockImplementation()!;
    d.query.mockImplementation(async (conn, sql, deadline) => {
      deadline.signal?.addEventListener('abort', () => order.push(`abort ${sql}`));
      return query(conn, sql, deadline);
    });
    d.destroy.mockImplementation(async () => {
      order.push('destroy');
    });
    // The clock moves between timers set for the same deadline, so a timer set later fires first.
    const now = Date.now.bind(Date);
    let tick = 0;
    const clock = vi.spyOn(Date, 'now').mockImplementation(() => now() + tick++);
    try {
      expect(byId(await testWarehouseConnection(SECTION, ORG, d)).readOnly.status).not.toBe('pass');
    } finally {
      clock.mockRestore();
    }
    expect(order).toEqual(['abort SHOW GRANTS TO ROLE "BASE_READER"', 'destroy']);
  });

  it('cancels a probe on Snowflake when the test deadline passes', async () => {
    const cancel = vi.fn();
    const executed: { sqlText: string; parameters?: Record<string, number> }[] = [];
    const connection = {
      execute: (options: { sqlText: string; parameters?: Record<string, number>; complete: (err: unknown, stmt: unknown, rows: Row[]) => void }) => {
        executed.push(options);
        // The session's own limit is read first (withStatementDeadline); the probe itself never answers.
        if (options.sqlText.startsWith('SHOW PARAMETERS')) options.complete(undefined, undefined, [{ value: '0' }]);
        return { cancel };
      },
    } as unknown as snowflake.Connection;
    const { deps: d } = deps({ connect: async () => connection, timeoutMs: 1_000 });
    const result = await testWarehouseConnection(SECTION, ORG, { ...d, query: defaultConnectionTestDeps.query });
    expect(byId(result).query).toMatchObject({ status: 'fail', message: 'SELECT 1 failed: Timed out: the test stops after 1s.' });
    expect(cancel).toHaveBeenCalledTimes(1);
    // Snowflake stops it too if this process is gone by then.
    expect(executed.find((e) => e.sqlText.startsWith('SELECT 1'))?.parameters).toEqual({ STATEMENT_TIMEOUT_IN_SECONDS: 11 });
    expect(d.destroy).toHaveBeenCalledWith(connection);
  });

  it('reports a failing SELECT 1 after a successful login', async () => {
    const { deps: d } = deps({ answers: answers({ 'SELECT 1': new Error(`Query execution failed: boom ${TOKEN}`) }) });
    const checks = byId(await testWarehouseConnection(SECTION, ORG, d));
    expect(checks.connect.status).toBe('pass');
    expect(checks.query).toMatchObject({ status: 'fail', message: 'SELECT 1 failed: Query execution failed: boom [redacted]' });
    expect(d.destroy).toHaveBeenCalled();
  });

  describe('warehouse', () => {
    it('fails when the session has no warehouse (missing or no USAGE)', async () => {
      const { deps: d } = deps({ answers: answers({ 'SELECT 1': [{ ...SESSION_ROW, WAREHOUSE: null }] }) });
      expect(byId(await testWarehouseConnection(SECTION, ORG, d)).warehouse).toMatchObject({
        status: 'fail',
        message: 'Warehouse "ANALYTICS_WH" doesn\'t exist, or role QUERY_READER has no USAGE on it.',
      });
    });

    it('fails when it is suspended without auto-resume, passes when it auto-resumes', async () => {
      const off = deps({ answers: answers({ 'SHOW WAREHOUSES': [{ name: 'ANALYTICS_WH', state: 'SUSPENDED', auto_resume: 'false' }] }) });
      expect(byId(await testWarehouseConnection(SECTION, ORG, off.deps)).warehouse).toMatchObject({ status: 'fail' });
      const on = deps({ answers: answers({ 'SHOW WAREHOUSES': [{ name: 'ANALYTICS_WH', state: 'SUSPENDED', auto_resume: 'true' }] }) });
      expect(byId(await testWarehouseConnection(SECTION, ORG, on.deps)).warehouse).toMatchObject({
        status: 'pass',
        message: 'Warehouse ANALYTICS_WH is suspended; it resumes on the first query.',
      });
    });

    it('quotes the warehouse name it got from Snowflake as a string literal', async () => {
      const { deps: d, queries } = deps({ answers: answers({ 'SELECT 1': [{ ...SESSION_ROW, WAREHOUSE: "O'WH" }], 'SHOW WAREHOUSES': [] }) });
      await testWarehouseConnection(SECTION, ORG, d);
      expect(queries).toContain("SHOW WAREHOUSES LIKE 'O''WH'");
    });
  });

  it('fails when the database or the schema is not visible', async () => {
    const noDb = deps({ answers: answers({ 'SELECT 1': [{ ...SESSION_ROW, DATABASE: null, SCHEMA: null }] }) });
    const dbChecks = byId(await testWarehouseConnection(SECTION, ORG, noDb.deps));
    expect(dbChecks.database.message).toBe('Database "ANALYTICS" doesn\'t exist, or role QUERY_READER can\'t see it.');
    expect(dbChecks.schemas.message).toBe('SHOW SCHEMAS lists 2 schemas in the account.');
    const noSchema = deps({ answers: answers({ 'SELECT 1': [{ ...SESSION_ROW, SCHEMA: null }] }) });
    expect(byId(await testWarehouseConnection(SECTION, ORG, noSchema.deps)).database.message).toBe(
      'Schema "MARTS" doesn\'t exist in ANALYTICS, or role QUERY_READER can\'t see it.',
    );
  });

  it('fails when SHOW SCHEMAS lists nothing', async () => {
    const { deps: d } = deps({ answers: answers({ 'SHOW TERSE SCHEMAS': [] }) });
    expect(byId(await testWarehouseConnection(SECTION, ORG, d)).schemas.status).toBe('fail');
  });

  describe('read-only check', () => {
    it('fails when the role, or a role it inherits, can change data, listing what and through which role', async () => {
      const { deps: d } = deps({
        answers: answers({
          'SHOW GRANTS TO ROLE "BASE_READER"': [
            { privilege: 'INSERT', granted_on: 'TABLE', name: 'ANALYTICS.MARTS.ORDERS' },
            { privilege: 'UPDATE', granted_on: 'TABLE', name: 'ANALYTICS.MARTS.ORDERS' },
            { privilege: 'OWNERSHIP', granted_on: 'SCHEMA', name: 'ANALYTICS.SCRATCH' },
            { privilege: 'OPERATE', granted_on: 'TASK', name: 'ANALYTICS.MARTS.T' },
          ],
        }),
      });
      const result = await testWarehouseConnection(SECTION, ORG, d);
      expect(result.ok).toBe(false);
      expect(byId(result).readOnly).toEqual({
        id: 'readOnly',
        label: 'Read-only role',
        status: 'fail',
        message:
          'Role QUERY_READER can change data: INSERT, UPDATE on table ANALYTICS.MARTS.ORDERS (via BASE_READER); OWNERSHIP on schema ANALYTICS.SCRATCH (via BASE_READER); OPERATE on task ANALYTICS.MARTS.T (via BASE_READER). Use a role with only USAGE and SELECT grants.',
      });
    });

    it.each([
      ['CREATE TABLE', 'SCHEMA'],
      ['MODIFY', 'DATABASE'],
      ['ADD SEARCH OPTIMIZATION', 'SCHEMA'],
      ['ALL', 'DATABASE'],
      ['WRITE', 'STAGE'],
      ['TRUNCATE', 'HYBRID_TABLE'],
      ['EVOLVE SCHEMA', 'ICEBERG_TABLE'],
      ['OWNERSHIP', 'SEMANTIC_VIEW'],
      ['CREATE DATABASE', 'ACCOUNT'],
      ['MANAGE GRANTS', 'ACCOUNT'],
      ['IMPORT SHARE', 'ACCOUNT'],
      ['EXECUTE TASK', 'ACCOUNT'],
      ['OPERATE', 'ALERT'],
      ['OWNERSHIP', 'ALERT'],
      ['EXECUTE ALERT', 'ACCOUNT'],
      ['OWNERSHIP', 'ROLE'],
      ['OWNERSHIP', 'DATABASE_ROLE'],
      ['OWNERSHIP', 'APPLICATION_ROLE'],
      ['OWNERSHIP', 'USER'],
    ])('treats %s on %s as changing data', async (privilege, grantedOn) => {
      const { deps: d } = deps({ answers: answers({ 'SHOW GRANTS TO ROLE "PUBLIC"': [{ privilege, granted_on: grantedOn, name: 'X' }] }) });
      expect(byId(await testWarehouseConnection(SECTION, ORG, d)).readOnly.status).toBe('fail');
    });

    it('says why owning a role or a user changes data', async () => {
      const { deps: d } = deps({
        answers: answers({
          'SHOW GRANTS TO ROLE "BASE_READER"': [
            { privilege: 'OWNERSHIP', granted_on: 'ROLE', name: 'LOADER' },
            { privilege: 'OWNERSHIP', granted_on: 'USER', name: 'SVC_LOADER' },
          ],
        }),
      });
      expect(byId(await testWarehouseConnection(SECTION, ORG, d)).readOnly.message).toBe(
        "Role QUERY_READER can change data: OWNERSHIP on role LOADER (via BASE_READER): can grant itself that role's privileges; OWNERSHIP on user SVC_LOADER (via BASE_READER): can change its credentials and sign in as it. Use a role with only USAGE and SELECT grants.",
      );
    });

    it.each([
      ['FROBNICATE', 'WIDGET'],
      ['USAGE', 'WIDGET'],
      ['APPLYBUDGET', 'DATABASE'],
      ['AUDIT', 'WAREHOUSE'],
      ['MANAGE WAREHOUSES', 'ACCOUNT'],
      ['OWNERSHIP', 'TAG'],
    ])('is unknown, not a pass, on %s on %s, which it does not recognize', async (privilege, grantedOn) => {
      const { deps: d } = deps({ answers: answers({ 'SHOW GRANTS TO ROLE "PUBLIC"': [{ privilege, granted_on: grantedOn, name: 'X' }] }) });
      const result = await testWarehouseConnection(SECTION, ORG, d);
      expect(byId(result).readOnly).toMatchObject({
        status: 'unknown',
        message: `No data-changing privileges found. Not known to be read-only: ${privilege} on ${grantedOn.toLowerCase()} X (via PUBLIC).`,
      });
      expect(result.ok).toBe(true);
    });

    it('is unknown, not a pass, on USAGE on a stage, which writes to the bucket of an external stage', async () => {
      const { deps: d } = deps({
        answers: answers({ 'SHOW GRANTS TO ROLE "PUBLIC"': [{ privilege: 'USAGE', granted_on: 'STAGE', name: 'ANALYTICS.RAW.S3_EXPORTS' }] }),
      });
      const result = await testWarehouseConnection(SECTION, ORG, d);
      expect(byId(result).readOnly).toMatchObject({
        status: 'unknown',
        message:
          "No data-changing privileges found. USAGE on stage ANALYTICS.RAW.S3_EXPORTS (via PUBLIC): if it's an external stage, the role can unload to it with COPY INTO.",
      });
      expect(result.ok).toBe(true);
    });

    it('names every stage with USAGE, and still fails on a data-changing grant next to them', async () => {
      const { deps: d } = deps({
        answers: answers({
          'SHOW GRANTS TO ROLE "PUBLIC"': [
            { privilege: 'DELETE', granted_on: 'TABLE', name: 'T' },
            { privilege: 'USAGE', granted_on: 'STAGE', name: 'S1' },
            { privilege: 'USAGE', granted_on: 'STAGE', name: 'S2' },
          ],
        }),
      });
      expect(byId(await testWarehouseConnection(SECTION, ORG, d)).readOnly).toMatchObject({
        status: 'fail',
        message:
          'Role QUERY_READER can change data: DELETE on table T (via PUBLIC). Use a role with only USAGE and SELECT grants. USAGE on stage S1 (via PUBLIC); USAGE on stage S2 (via PUBLIC): if any is an external stage, the role can unload to them with COPY INTO.',
      });
    });

    it('passes READ on a stage, which only reads an internal stage', async () => {
      const { deps: d } = deps({ answers: answers({ 'SHOW GRANTS TO ROLE "PUBLIC"': [{ privilege: 'READ', granted_on: 'STAGE', name: 'S' }] }) });
      expect(byId(await testWarehouseConnection(SECTION, ORG, d)).readOnly.status).toBe('pass');
    });

    it('still fails on a data-changing grant next to unrecognized ones, listing at most five of those', async () => {
      const { deps: d } = deps({
        answers: answers({
          'SHOW GRANTS TO ROLE "PUBLIC"': [{ privilege: 'DELETE', granted_on: 'TABLE', name: 'T' }, ...many(7, 'FROBNICATE', 'WIDGET')],
        }),
      });
      expect(byId(await testWarehouseConnection(SECTION, ORG, d)).readOnly).toMatchObject({
        status: 'fail',
        message: expect.stringMatching(
          /^Role QUERY_READER can change data: DELETE on table T \(via PUBLIC\)\. .* Not known to be read-only: FROBNICATE on widget OBJ_WIDGET_0 \(via PUBLIC\);.*; and 2 more\.$/,
        ),
      });
    });

    it('lists at most five findings', async () => {
      const grants = Array.from({ length: 7 }, (_, i) => ({ privilege: 'DELETE', granted_on: 'TABLE', name: `T${i}` }));
      const { deps: d } = deps({ answers: answers({ 'SHOW GRANTS TO ROLE "PUBLIC"': grants }) });
      expect(byId(await testWarehouseConnection(SECTION, ORG, d)).readOnly.message).toContain('DELETE on table T4 (via PUBLIC); and 2 more.');
    });

    it('fails on an administrative role without listing its grants', async () => {
      const { deps: d, queries } = deps({
        answers: answers({ 'SHOW GRANTS TO ROLE "BASE_READER"': [{ privilege: 'USAGE', granted_on: 'ROLE', name: 'SYSADMIN' }] }),
      });
      expect(byId(await testWarehouseConnection(SECTION, ORG, d)).readOnly.message).toContain('inherits SYSADMIN, which can change anything');
      expect(queries).not.toContain('SHOW GRANTS TO ROLE "SYSADMIN"');
    });

    it('walks secondary roles too', async () => {
      const { deps: d, queries } = deps({
        answers: answers({
          'SELECT 1': [{ ...SESSION_ROW, SECONDARY_ROLES: '{"roles":"ANALYST","value":"ALL"}' }],
          'SHOW GRANTS TO ROLE "ANALYST"': [{ privilege: 'CREATE TABLE', granted_on: 'SCHEMA', name: 'ANALYTICS.SCRATCH' }],
        }),
      });
      expect(byId(await testWarehouseConnection(SECTION, ORG, d)).readOnly.status).toBe('fail');
      expect(queries).toContain('SHOW GRANTS TO ROLE "ANALYST"');
    });

    it("judges a realistic production role tree on the two grants that change data, with notes for the side effects", async () => {
      const { deps: d, queries } = deps({ answers: realisticAnswers() });
      const result = await testWarehouseConnection(SECTION, ORG, d);
      const readOnly = byId(result).readOnly;
      expect(result.ok).toBe(false);
      expect(readOnly.status).toBe('fail');
      expect(readOnly.message).toBe(
        'Role QUERY_AGENT can change data: CREATE AGENT on schema SNOWFLAKE_INTELLIGENCE.AGENTS (via REPORTING); CREATE SCHEMA on database SNOWFLAKE_LEARNING_DB (via SNOWFLAKE_LEARNING_ROLE). Use a role with only USAGE and SELECT grants.',
      );
      expect(readOnly.notes).toHaveLength(3);
      expect(readOnly.notes![0]).toBe('Can change warehouse settings: APPLYBUDGET, MODIFY on warehouse REPORTING_WH (via REPORTING).');
      // The same tag through the role and its 45 database roles is one finding.
      expect(readOnly.notes![1]).toBe(
        'Can set tags or policies: APPLY on tag SNOWFLAKE.ALERT.PRODUCT_CATEGORY (via QUERY_AGENT, SNOWFLAKE.ALERT_VIEWER, SNOWFLAKE.DB_ROLE_1, SNOWFLAKE.DB_ROLE_2, SNOWFLAKE.DB_ROLE_3, and 41 more); APPLY on tag SNOWFLAKE.ALERT.SUBCATEGORY (via QUERY_AGENT); APPLY on tag SNOWFLAKE.CORE.CERTIFICATION_STATUS (via QUERY_AGENT).',
      );
      expect(readOnly.notes![2]).toBe(
        "Can call 23 stored procedures (via QUERY_AGENT), which run with their owner's rights; the SQL tools never CALL them.",
      );
      // None of the read or feature grants (CLASS, REFERENCE_USAGE, PUBLIC's account-level defaults, AI gateway, models, instance roles) show up.
      expect(JSON.stringify(readOnly)).not.toMatch(/class|account|reference_usage|ai gateway|ai_gateway|model|instance|semantic|operate|monitor/i);
      // Database and application roles are walked with SQL that names them as SHOW GRANTS returned them.
      expect(queries).toContain('SHOW GRANTS TO DATABASE ROLE SNOWFLAKE.ALERT_VIEWER');
      expect(queries).toContain('SHOW GRANTS TO APPLICATION ROLE SNOWFLAKE."CORTEX-MODEL-ROLE-ALL"');
      expect(queries).toContain('SHOW GRANTS TO ROLE "PROD_READER"');
      // Each role once, however many roles grant it.
      expect(new Set(queries).size).toBe(queries.length);
    });

    it("passes a read-only role with PUBLIC's account-level defaults, classes, tags and database roles, noting the tags", async () => {
      const { deps: d } = deps({
        answers: answers({
          'SHOW GRANTS TO ROLE "BASE_READER"': [
            { privilege: 'INSTANTIATE', granted_on: 'CLASS', name: 'SNOWFLAKE.CORE.BUDGET' },
            { privilege: 'USAGE', granted_on: 'CLASS', name: 'SNOWFLAKE.CORE.BUDGET' },
            { privilege: 'REFERENCE_USAGE', granted_on: 'DATABASE', name: 'OTHER_DB' },
            { privilege: 'APPLY', granted_on: 'TAG', name: 'SNOWFLAKE.CORE.CERTIFICATION_STATUS' },
            { privilege: 'USAGE', granted_on: 'DATABASE_ROLE', name: 'SNOWFLAKE.ALERT_VIEWER' },
          ],
          'SHOW GRANTS TO DATABASE ROLE SNOWFLAKE.ALERT_VIEWER': DATABASE_ROLE_GRANTS,
          'SHOW GRANTS TO ROLE "PUBLIC"': PUBLIC_DEFAULTS,
        }),
      });
      const readOnly = byId(await testWarehouseConnection(SECTION, ORG, d)).readOnly;
      expect(readOnly).toEqual({
        id: 'readOnly',
        label: 'Read-only role',
        status: 'pass',
        message: "Role QUERY_READER and the roles it inherits can't change data.",
        notes: [
          'Can set tags or policies: APPLY on tag SNOWFLAKE.CORE.CERTIFICATION_STATUS (via BASE_READER); APPLY on tag SNOWFLAKE.ALERT.PRODUCT_CATEGORY (via SNOWFLAKE.ALERT_VIEWER).',
        ],
      });
    });

    it('has no notes for a role with only reads', async () => {
      const readOnly = byId(await testWarehouseConnection(SECTION, ORG, deps().deps)).readOnly;
      expect(readOnly).toMatchObject({ status: 'pass' });
      expect(readOnly).not.toHaveProperty('notes');
    });

    it('walks application roles and the database roles they grant', async () => {
      const { deps: d, queries } = deps({
        answers: answers({
          'SHOW GRANTS TO ROLE "PUBLIC"': [{ privilege: 'USAGE', granted_on: 'APPLICATION_ROLE', name: 'SOME_APP.APP_USER' }],
          'SHOW GRANTS TO APPLICATION ROLE SOME_APP.APP_USER': [
            { privilege: 'USAGE', granted_on: 'APPLICATION_ROLE', name: 'SOME_APP.APP_ADMIN' },
            { privilege: 'USAGE', granted_on: 'DATABASE_ROLE', name: 'ANALYTICS.WRITER' },
          ],
          'SHOW GRANTS TO APPLICATION ROLE SOME_APP.APP_ADMIN': [],
          'SHOW GRANTS TO DATABASE ROLE ANALYTICS.WRITER': [{ privilege: 'INSERT', granted_on: 'TABLE', name: 'ANALYTICS.MARTS.ORDERS' }],
        }),
      });
      expect(byId(await testWarehouseConnection(SECTION, ORG, d)).readOnly.message).toBe(
        'Role QUERY_READER can change data: INSERT on table ANALYTICS.MARTS.ORDERS (via ANALYTICS.WRITER). Use a role with only USAGE and SELECT grants.',
      );
      expect(queries).toContain('SHOW GRANTS TO APPLICATION ROLE SOME_APP.APP_ADMIN');
    });

    it('is unknown, not a pass, when some grants cannot be read', async () => {
      const unreadable = deps({ answers: answers({ 'SHOW GRANTS TO ROLE "BASE_READER"': new Error('Insufficient privileges') }) });
      const result = await testWarehouseConnection(SECTION, ORG, unreadable.deps);
      expect(byId(result).readOnly).toMatchObject({ status: 'unknown', message: "No data-changing privileges found. Couldn't be read: role BASE_READER." });
      // Unknown doesn't fail the test.
      expect(result.ok).toBe(true);

      const dbRole = deps({
        answers: answers({ 'SHOW GRANTS TO ROLE "PUBLIC"': [{ privilege: 'USAGE', granted_on: 'DATABASE_ROLE', name: 'ANALYTICS.READER' }] }),
      });
      expect(byId(await testWarehouseConnection(SECTION, ORG, dbRole.deps)).readOnly).toMatchObject({
        status: 'unknown',
        message: expect.stringContaining("Couldn't be read: database role ANALYTICS.READER."),
      });

      const unknownKind = deps({
        answers: answers({ 'SHOW GRANTS TO ROLE "PUBLIC"': [{ privilege: 'USAGE', granted_on: 'FUTURE_ROLE', name: 'X.Y' }] }),
      });
      expect(byId(await testWarehouseConnection(SECTION, ORG, unknownKind.deps)).readOnly.message).toContain('future role X.Y');

      const secondary = deps({ answers: answers({ 'SELECT 1': [{ ...SESSION_ROW, SECONDARY_ROLES: 'not json' }] }) });
      expect(byId(await testWarehouseConnection(SECTION, ORG, secondary.deps)).readOnly.message).toContain('secondary roles');
    });

    it('still fails on a data-changing grant when other grants cannot be read', async () => {
      const { deps: d } = deps({
        answers: answers({
          'SHOW GRANTS TO ROLE "BASE_READER"': new Error('Insufficient privileges'),
          'SHOW GRANTS TO ROLE "PUBLIC"': [{ privilege: 'DELETE', granted_on: 'TABLE', name: 'T' }],
        }),
      });
      expect(byId(await testWarehouseConnection(SECTION, ORG, d)).readOnly).toMatchObject({
        status: 'fail',
        message: "Role QUERY_READER can change data: DELETE on table T (via PUBLIC). Use a role with only USAGE and SELECT grants. Couldn't be read: role BASE_READER.",
      });
    });

    it('quotes role names as identifiers', async () => {
      const { deps: d, queries } = deps({
        answers: answers({ 'SELECT 1': [{ ...SESSION_ROW, ROLE: 'odd"role' }], 'SHOW GRANTS TO ROLE "odd""role"': [] }),
      });
      await testWarehouseConnection(SECTION, ORG, d);
      expect(queries).toContain('SHOW GRANTS TO ROLE "odd""role"');
    });

    it('never runs SQL for a role name with a semicolon or line break', async () => {
      const { deps: d, queries } = deps({
        answers: answers({
          'SHOW GRANTS TO ROLE "PUBLIC"': [
            { privilege: 'USAGE', granted_on: 'DATABASE_ROLE', name: 'DB.R; DROP DATABASE DB' },
            { privilege: 'USAGE', granted_on: 'APPLICATION_ROLE', name: 'APP.R\nDROP DATABASE DB' },
            { privilege: 'USAGE', granted_on: 'ROLE', name: 'R;X' },
          ],
        }),
      });
      const readOnly = byId(await testWarehouseConnection(SECTION, ORG, d)).readOnly;
      expect(readOnly.status).toBe('unknown');
      expect(readOnly.message).toContain('database role DB.R; DROP DATABASE DB');
      expect(queries.some((q) => q.includes('DROP') || q.includes('R;X'))).toBe(false);
    });

    it("runs a level's lookups in parallel", async () => {
      const pending = new Map<string, () => void>();
      const deferred = (name: string, rows: Row[] = []) => () => new Promise<Row[]>((resolve) => pending.set(name, () => resolve(rows)));
      const { deps: d } = deps({
        answers: answers({
          'SHOW GRANTS TO ROLE "BASE_READER"': [
            { privilege: 'USAGE', granted_on: 'ROLE', name: 'A' },
            { privilege: 'USAGE', granted_on: 'ROLE', name: 'B' },
            { privilege: 'USAGE', granted_on: 'DATABASE_ROLE', name: 'DB.C' },
          ],
          'SHOW GRANTS TO ROLE "A"': deferred('A'),
          'SHOW GRANTS TO ROLE "B"': deferred('B', [{ privilege: 'INSERT', granted_on: 'TABLE', name: 'T' }]),
          'SHOW GRANTS TO DATABASE ROLE DB.C': deferred('DB.C'),
        }),
      });
      const running = testWarehouseConnection(SECTION, ORG, d);
      // All three start before any finishes.
      await vi.waitFor(() => expect([...pending.keys()].sort()).toEqual(['A', 'B', 'DB.C']));
      for (const name of ['DB.C', 'B', 'A']) pending.get(name)!();
      expect(byId(await running).readOnly.message).toContain('INSERT on table T (via B)');
    });

    it('is unknown, never a failure, when the grants take longer than its own budget, and still closes the connection', async () => {
      const { deps: d } = deps({ answers: answers({ 'SHOW GRANTS TO ROLE "BASE_READER"': 'hang' }), readOnlyTimeoutMs: 50 });
      const result = await testWarehouseConnection(SECTION, ORG, d);
      expect(result.ok).toBe(true);
      expect(byId(result).readOnly).toEqual({
        id: 'readOnly',
        label: 'Read-only role',
        status: 'unknown',
        message:
          "No data-changing privileges found so far. Grants couldn't all be read within 0s (SHOW GRANTS is slow for roles with many grants). Not reached: role BASE_READER.",
      });
      expect(d.destroy).toHaveBeenCalledWith(FAKE_CONNECTION);
    });

    it('still fails at its deadline on what it found, and names the roles it did not reach', async () => {
      const { deps: d } = deps({
        answers: answers({
          'SHOW GRANTS TO ROLE "PUBLIC"': [{ privilege: 'CREATE SCHEMA', granted_on: 'DATABASE', name: 'DB' }],
          'SHOW GRANTS TO ROLE "BASE_READER"': [{ privilege: 'USAGE', granted_on: 'ROLE', name: 'SLOW' }],
          'SHOW GRANTS TO ROLE "SLOW"': 'hang',
        }),
        readOnlyTimeoutMs: 50,
      });
      expect(byId(await testWarehouseConnection(SECTION, ORG, d)).readOnly).toMatchObject({
        status: 'fail',
        message: expect.stringMatching(/^Role QUERY_READER can change data: CREATE SCHEMA on database DB \(via PUBLIC\)\..* Grants couldn't all be read within 0s .* Not reached: role SLOW\.$/),
      });
    });

    it('has its own budget: it runs past the deadline of the other checks', async () => {
      const slow = () => new Promise<Row[]>((resolve) => setTimeout(() => resolve([]), 100));
      const { deps: d } = deps({ answers: answers({ 'SHOW GRANTS TO ROLE "BASE_READER"': slow }), timeoutMs: 50, readOnlyTimeoutMs: 1_000 });
      vi.useFakeTimers();
      try {
        const running = testWarehouseConnection(SECTION, ORG, d);
        await vi.advanceTimersByTimeAsync(100);
        const result = await running;
        expect(result.checks.every((c) => c.status === 'pass')).toBe(true);
      } finally {
        vi.useRealTimers();
      }
    });

    it('stops walking a hierarchy past 100 lookups', async () => {
      const table = answers();
      for (let i = 0; i < 120; i++) table[`SHOW GRANTS TO ROLE "R${i}"`] = [{ privilege: 'USAGE', granted_on: 'ROLE', name: `R${i + 1}` }];
      table['SHOW GRANTS TO ROLE "BASE_READER"'] = [{ privilege: 'USAGE', granted_on: 'ROLE', name: 'R0' }];
      const { deps: d, queries } = deps({ answers: table });
      const readOnly = byId(await testWarehouseConnection(SECTION, ORG, d)).readOnly;
      // QUERY_READER, PUBLIC, BASE_READER, R0..R96.
      expect(queries.filter((q) => q.startsWith('SHOW GRANTS')).length).toBe(100);
      expect(readOnly).toMatchObject({
        status: 'unknown',
        message: 'No data-changing privileges found so far. Not reached (more than 100 roles to look up): role R97.',
      });
    });
  });

  it('never returns the secret in any message', async () => {
    const scenarios: ConnectionTestDeps[] = [
      deps().deps,
      deps({ connect: async () => { throw sdkError(1, TOKEN); } }).deps,
      deps({ answers: answers({ 'SHOW TERSE SCHEMAS': new Error(TOKEN), 'SHOW GRANTS TO ROLE "PUBLIC"': new Error(TOKEN) }) }).deps,
    ];
    for (const d of scenarios) expect(JSON.stringify(await testWarehouseConnection(SECTION, ORG, d))).not.toContain(TOKEN);
  });
});
