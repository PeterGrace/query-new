import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { NextRequest } from 'next/server';
import { WarehouseLimitError } from '@/lib/warehouse/query-errors';
import { QueryTimeoutError } from '@/lib/warehouse/errors';
import { QUERY_FAILED_MESSAGE } from '@/lib/warehouse/query-failure';

/**
 * POST /api/papers/[id]/blocks/run: run a data block's SQL. The DB, paper
 * access, the warehouse and the query itself are mocked; the read-only check
 * and the payload checks are the real ones.
 */

const PAPER_ID = '11111111-1111-4111-8111-111111111111';
const ARTIFACT_ID = '22222222-2222-4222-8222-222222222222';
const selects: unknown[][] = [];
const updates: Record<string, unknown>[] = [];
const inserts: Record<string, unknown>[] = [];

vi.mock('@/lib/db', () => ({
  db: {
    select: () => {
      const c: Record<string, unknown> = {
        from: () => c,
        where: () => c,
        then: (resolve: (v: unknown) => unknown) => Promise.resolve(selects.shift() ?? []).then(resolve),
      };
      return c;
    },
    update: () => ({
      set: (values: Record<string, unknown>) => ({
        where: () => ({
          returning: async () => {
            updates.push(values);
            return [{ id: ARTIFACT_ID }];
          },
        }),
      }),
    }),
    insert: () => ({
      values: (values: Record<string, unknown>) => ({
        returning: async () => {
          inserts.push(values);
          return [{ id: 'new-artifact' }];
        },
      }),
    }),
  },
}));
vi.mock('@/lib/db/helpers', () => ({ getAuthenticatedUser: vi.fn(async () => ({ id: 'u', email: 'u@example.com' })) }));
vi.mock('@/lib/orgs/context', () => ({ resolveOrgId: vi.fn(async () => 'org-1') }));
const loadOwnOrgPaper = vi.fn();
vi.mock('@/lib/paper/access', () => ({ loadOwnOrgPaper }));
const resolveWarehouse = vi.fn();
vi.mock('@/lib/warehouse/adapters/snowflake/resolve', () => ({ resolveWarehouse }));
const executeQuerySnowflake = vi.fn();
vi.mock('@/lib/agent/tools/snowflake', () => ({ executeQuerySnowflake, QUERY_DEFAULT_LIMIT: 500 }));
const listRunConnections = vi.fn();
vi.mock('@/lib/warehouse/run-connections', () => ({ listRunConnections }));
const getConnection = vi.fn();
vi.mock('@/lib/warehouse/connections', () => ({ getConnection }));
vi.mock('@/lib/orgs/platform', () => ({ hostPolicyForOrg: () => ({ allowPrivate: false }) }));

const { POST } = await import('./route');

const SQL_TEXT = 'SELECT month, arr FROM t';
const CHART = { type: 'bar', data: [{ MONTH: 'Jan', ARR: 1 }], xAxis: 'MONTH', yAxis: 'ARR', title: 'ARR' };

function run(body: unknown) {
  return POST(
    new NextRequest(`http://localhost/api/papers/${PAPER_ID}/blocks/run`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify(body),
    }),
    { params: Promise.resolve({ id: PAPER_ID }) },
  );
}

let errorSpy: ReturnType<typeof vi.spyOn>;

beforeEach(() => {
  selects.length = 0;
  updates.length = 0;
  inserts.length = 0;
  loadOwnOrgPaper.mockReset().mockResolvedValue({ paper: { id: PAPER_ID, sessionId: 's1', userId: 'owner', orgId: 'org-1' }, access: { canEdit: true } });
  resolveWarehouse.mockReset().mockImplementation(async (_ctx: unknown, id?: string, chosen?: { id?: string }) => {
    if (chosen) chosen.id = id ?? 'warehouse';
    return { id: 'conn' };
  });
  listRunConnections.mockReset().mockResolvedValue([]);
  getConnection.mockReset();
  executeQuerySnowflake.mockReset().mockResolvedValue({
    raw: { columns: ['MONTH', 'ARR'], rows: [{ MONTH: 'Feb', ARR: 2 }], row_count: 1, execution_time_ms: 5 },
    model: {},
  });
  errorSpy = vi.spyOn(console, 'error').mockImplementation(() => {});
});

afterEach(() => {
  errorSpy.mockRestore();
});

describe('POST /api/papers/[id]/blocks/run', () => {
  it('400s a chart without a payload before the warehouse is touched', async () => {
    const res = await run({ sql: SQL_TEXT, kind: 'chart' });
    expect(res.status).toBe(400);
    expect(resolveWarehouse).not.toHaveBeenCalled();
    expect(executeQuerySnowflake).not.toHaveBeenCalled();
  });

  it('400s a payload that does not fit its kind before the warehouse is touched', async () => {
    for (const [kind, payload] of [['chart', { type: 'bar' }], ['story', { kind: 'kpis' }], ['story', CHART]] as const) {
      expect((await run({ sql: SQL_TEXT, kind, payload })).status).toBe(400);
    }
    expect(resolveWarehouse).not.toHaveBeenCalled();
    expect(executeQuerySnowflake).not.toHaveBeenCalled();
    expect(selects).toEqual([]);
  });

  it('400s an unknown kind', async () => {
    expect((await run({ sql: SQL_TEXT, kind: 'kpis', payload: CHART })).status).toBe(400);
    expect(executeQuerySnowflake).not.toHaveBeenCalled();
  });

  it("runs a table block's SQL without a payload", async () => {
    const res = await run({ sql: SQL_TEXT, kind: 'table' });
    expect(res.status).toBe(200);
    expect((await res.json()).payload).toEqual({ columns: ['MONTH', 'ARR'], rows: [{ MONTH: 'Feb', ARR: 2 }], rowCount: 1 });
    expect(inserts).toMatchObject([{ sessionId: 's1', type: 'table', query: SQL_TEXT }]);
  });

  it("updates the block's own chart artifact", async () => {
    selects.push([{ id: ARTIFACT_ID, sessionId: 's1', type: 'chart', query: 'SELECT 1', connectionId: null }]);
    const res = await run({ sql: SQL_TEXT, kind: 'chart', payload: CHART, artifactId: ARTIFACT_ID });
    expect(res.status).toBe(200);
    expect((await res.json()).artifactId).toBe(ARTIFACT_ID);
    expect(updates).toMatchObject([{ data: { ...CHART, data: [{ MONTH: 'Feb', ARR: 2 }] }, query: SQL_TEXT }]);
    expect(inserts).toEqual([]);
  });

  it('does not overwrite an artifact of another type, or one without SQL', async () => {
    for (const artifact of [
      { id: ARTIFACT_ID, sessionId: 's1', type: 'document', query: 'SELECT 1', connectionId: null },
      { id: ARTIFACT_ID, sessionId: 's1', type: 'chart', query: null, connectionId: null },
    ]) {
      selects.push([artifact]);
      const res = await run({ sql: SQL_TEXT, kind: 'chart', payload: CHART, artifactId: ARTIFACT_ID });
      expect(res.status).toBe(200);
      expect((await res.json()).artifactId).toBe('new-artifact');
    }
    expect(updates).toEqual([]);
    expect(inserts).toHaveLength(2);
  });

  it('hides a Snowflake login failure and saves nothing', async () => {
    const failure = new Error('Failed to connect to xy12345.eu-west-1.snowflakecomputing.com:443: JWT token is invalid for user SVC_QUERY_PROD');
    executeQuerySnowflake.mockRejectedValue(failure);

    const res = await run({ sql: SQL_TEXT, kind: 'table' });
    const body = await res.json();
    const logged = errorSpy.mock.calls[0][0] as string;

    expect(res.status).toBe(502);
    expect(body).toEqual({ error: QUERY_FAILED_MESSAGE });
    expect(JSON.stringify(body)).not.toMatch(/xy12345|SVC_QUERY_PROD/);
    expect(logged).toMatch(/: no code$/);
    expect(logged).not.toContain(failure.message);
    expect(logged).not.toContain(SQL_TEXT);
    expect(updates).toEqual([]);
    expect(inserts).toEqual([]);
  });

  it('shows a Snowflake SQL error after redacting its host', async () => {
    executeQuerySnowflake.mockRejectedValue(
      new Error("Query execution failed: SQL compilation error: invalid identifier 'xy12345.eu-west-1.snowflakecomputing.com'", {
        cause: { sqlState: '42000', code: '000904' },
      }),
    );

    const res = await run({ sql: SQL_TEXT, kind: 'table' });
    const body = await res.json();

    expect(res.status).toBe(400);
    expect(body).toEqual({ error: "Query execution failed: SQL compilation error: invalid identifier '[redacted]'" });
    expect(JSON.stringify(body)).not.toContain('xy12345');
    expect(updates).toEqual([]);
    expect(inserts).toEqual([]);
  });

  it('answers a warehouse limit with its 429', async () => {
    const message = 'Your organization has reached its hourly warehouse query limit.';
    executeQuerySnowflake.mockRejectedValue(new WarehouseLimitError('warehouseQueriesPerHour', message));

    const res = await run({ sql: SQL_TEXT, kind: 'table' });

    expect(res.status).toBe(429);
    expect(await res.json()).toEqual({ error: message });
  });

  it('answers a query timeout with its 504', async () => {
    executeQuerySnowflake.mockRejectedValue(new QueryTimeoutError('timeout', 120_000));

    const res = await run({ sql: SQL_TEXT, kind: 'table' });

    expect(res.status).toBe(504);
    expect(await res.json()).toEqual({ error: 'Query timed out after 120s. Narrow the query and try again.' });
  });

  describe('on another engine', () => {
    const conn = (id: string, type: 'snowflake' | 'postgres', isDefault = false) => ({ id, label: id, type, dialect: type, default: isDefault, scope: [] });
    const pgClient = { runQuery: vi.fn(), close: vi.fn(async () => {}) };
    const connect = vi.fn();
    const errorCode = vi.fn((_error: unknown) => 'postgres-error');
    const isInputError = vi.fn((_error: unknown) => false);
    const adapter = { connect, errorCode, isInputError };

    beforeEach(() => {
      listRunConnections.mockResolvedValue([conn('warehouse', 'snowflake', true), conn('app_db', 'postgres')]);
      pgClient.close.mockClear();
      connect.mockReset().mockResolvedValue(pgClient);
      errorCode.mockClear().mockReturnValue('postgres-error');
      isInputError.mockClear().mockImplementation((error: unknown) => error instanceof Error && error.message.includes('relation'));
      getConnection.mockResolvedValue({ id: 'app_db', type: 'postgres', settings: { host: 'db' }, secrets: { password: 'x' }, adapter });
    });

    it("refreshes a block on a Postgres connection through its adapter, not Snowflake's", async () => {
      selects.push([{ id: ARTIFACT_ID, sessionId: 's1', type: 'chart', query: SQL_TEXT, connectionId: 'app_db' }]);
      const res = await run({ sql: SQL_TEXT, kind: 'chart', payload: CHART, artifactId: ARTIFACT_ID, connectionId: 'app_db' });
      expect(res.status).toBe(200);
      expect((await res.json()).connectionId).toBe('app_db');
      expect(resolveWarehouse).not.toHaveBeenCalled();
      expect(getConnection).toHaveBeenCalledWith('org-1', 'app_db');
      expect(connect).toHaveBeenCalledWith({ host: 'db' }, { password: 'x' }, { hostPolicy: { allowPrivate: false } });
      expect(executeQuerySnowflake).toHaveBeenCalledWith(pgClient, expect.anything(), expect.objectContaining({ connectionId: 'app_db' }), expect.anything());
      expect(pgClient.close).toHaveBeenCalled();
      expect(updates).toMatchObject([{ query: SQL_TEXT, connectionId: 'app_db' }]);
    });

    it("runs an unnamed block on the org's default when that isn't Snowflake", async () => {
      listRunConnections.mockResolvedValue([conn('app_db', 'postgres', true)]);
      const res = await run({ sql: SQL_TEXT, kind: 'table' });
      expect(res.status).toBe(200);
      expect(resolveWarehouse).not.toHaveBeenCalled();
      expect(inserts).toMatchObject([{ connectionId: 'app_db' }]);
    });

    it("uses the Postgres adapter's failure rule and code", async () => {
      const inputError = new Error("syntax error at or near 'xy12345.eu-west-1.snowflakecomputing.com'");
      const nonInputError = new Error('SQL compilation error: invalid identifier', { cause: { sqlState: '42000', code: '000904' } });
      isInputError.mockImplementation((error: unknown) => error === inputError);
      errorCode.mockImplementation((error: unknown) => (error === inputError ? 'postgres-input' : 'postgres-network'));

      executeQuerySnowflake.mockRejectedValueOnce(inputError);
      const inputRes = await run({ sql: SQL_TEXT, kind: 'table', connectionId: 'app_db' });
      const inputBody = await inputRes.json();
      const inputLog = errorSpy.mock.calls[0][0] as string;

      expect(inputRes.status).toBe(400);
      expect(inputBody).toEqual({ error: "syntax error at or near '[redacted]'" });
      expect(JSON.stringify(inputBody)).not.toContain('xy12345');
      expect(isInputError).toHaveBeenCalledWith(inputError);
      expect(errorCode).toHaveBeenCalledWith(inputError);
      expect(inputLog).toMatch(/: postgres-input$/);
      expect(inputLog).not.toContain(inputError.message);
      expect(inputLog).not.toContain(SQL_TEXT);

      executeQuerySnowflake.mockRejectedValueOnce(nonInputError);
      const nonInputRes = await run({ sql: SQL_TEXT, kind: 'table', connectionId: 'app_db' });

      expect(nonInputRes.status).toBe(502);
      expect(await nonInputRes.json()).toEqual({ error: QUERY_FAILED_MESSAGE });
      expect(isInputError).toHaveBeenLastCalledWith(nonInputError);
      expect(errorCode).toHaveBeenLastCalledWith(nonInputError);
      expect(errorSpy.mock.calls[1][0]).toMatch(/: postgres-network$/);
      expect((errorSpy.mock.calls[1][0] as string)).not.toContain(nonInputError.message);
      expect(pgClient.close).toHaveBeenCalledTimes(2);
      expect(updates).toEqual([]);
      expect(inserts).toEqual([]);
    });

    it("503s when the connection can't connect, and closes after a failed query", async () => {
      connect.mockRejectedValueOnce(new Error('ECONNREFUSED'));
      expect((await run({ sql: SQL_TEXT, kind: 'table', connectionId: 'app_db' })).status).toBe(503);
      executeQuerySnowflake.mockRejectedValueOnce(new Error('relation "t" does not exist'));
      expect((await run({ sql: SQL_TEXT, kind: 'table', connectionId: 'app_db' })).status).toBe(400);
      expect(pgClient.close).toHaveBeenCalledTimes(1);
      expect(inserts).toEqual([]);
    });

    it("checks the SQL by the block's engine, not Snowflake's rules", async () => {
      const json = "select payload->>'id' as id from events";
      expect((await run({ sql: json, kind: 'table', connectionId: 'app_db' })).status).toBe(200);
      expect(executeQuerySnowflake).toHaveBeenCalledWith(pgClient, expect.objectContaining({ sql: json }), expect.anything(), expect.anything());
      // Snowflake's rules refuse it, and a write is refused on either.
      expect((await run({ sql: json, kind: 'table', connectionId: 'warehouse' })).status).toBe(400);
      expect((await run({ sql: 'delete from events', kind: 'table', connectionId: 'app_db' })).status).toBe(400);
      expect(executeQuerySnowflake).toHaveBeenCalledTimes(1);
    });

    it('keeps a Snowflake connection on resolveWarehouse', async () => {
      const res = await run({ sql: SQL_TEXT, kind: 'table', connectionId: 'warehouse' });
      expect(res.status).toBe(200);
      expect(resolveWarehouse).toHaveBeenCalledWith(expect.anything(), 'warehouse', expect.anything(), { deadline: { timeoutMs: expect.any(Number), signal: expect.any(AbortSignal) } });
      expect(getConnection).not.toHaveBeenCalled();
    });
  });

  it('ignores an artifact id that is not a uuid', async () => {
    const res = await run({ sql: SQL_TEXT, kind: 'chart', payload: CHART, artifactId: '------------------------------------' });
    expect(res.status).toBe(200);
    expect(updates).toEqual([]);
    expect(inserts).toHaveLength(1);
  });
});
