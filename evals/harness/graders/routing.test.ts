import { describe, it, expect } from 'vitest';
import { extractReferencedModels, isQueryableExpected, normalizeName, type ReferencedModels } from './routing-extract';
import { gradeRouting, ROUTING_SCORE } from './routing';
import type { EvalTrace, TableRoutingExpectation, ToolCall } from '../types';

function trace(toolCalls: ToolCall[], status: EvalTrace['status'] = 'completed'): EvalTrace {
  return {
    runId: 'r',
    sessionId: 's',
    status,
    toolCalls,
    finalText: '',
    artifacts: [],
    tokens: { input: 0, output: 0 },
    durationMs: 0,
  };
}
const sql = (q: string): ToolCall => ({ name: 'query_snowflake', input: { sql: q } });

const empty: ReferencedModels = { sqlTables: [], cubes: [], describedTables: [], dbtModels: [], all: [], connections: [] };
function routing(expectedTables: string[], layer: TableRoutingExpectation['layer']): TableRoutingExpectation {
  return { expectedTables, layer, domain: 'd', difficulty: 'medium', rationale: '', referenceSql: '' };
}

describe('normalizeName', () => {
  it('strips db/schema prefixes to the leaf', () => {
    expect(normalizeName('RAW.APP_EVENTS.PAGE_VIEW_TRANSACTIONS')).toBe('page_view_transactions');
    expect(normalizeName('reporting.marts.fact_x')).toBe('fact_x');
  });
  it('handles "source: schema.table"', () => {
    expect(normalizeName('source: app_events.page_view_transactions')).toBe('page_view_transactions');
  });
  it('reduces a dbt file path to the model name', () => {
    expect(normalizeName('dbt_project/models/intermediate/int_stripe__subscriptions.sql')).toBe('int_stripe__subscriptions');
  });
  it('strips quotes and lowercases', () => {
    expect(normalizeName('"Fact_Campaign_Daily"')).toBe('fact_campaign_daily');
  });
});

describe('extractReferencedModels — SQL', () => {
  it('reads run_sql calls, and query_snowflake ones from before the rename', () => {
    const r = extractReferencedModels(
      trace([
        { name: 'run_sql', input: { sql: 'SELECT * FROM marts.fact_a' } },
        { name: 'query_snowflake', input: { sql: 'SELECT * FROM marts.fact_b' } },
      ]),
    );
    expect(r.sqlTables).toEqual(['fact_a', 'fact_b']);
  });

  it('reads the connection each run_sql and describe_table call named (W.9), in first-use order', () => {
    const r = extractReferencedModels(
      trace([
        { name: 'run_sql', input: { connection: 'app_db', sql: 'SELECT * FROM public.users' } },
        { name: 'describe_table', input: { connection: 'finance', table: 'marts.fact_a' } },
        { name: 'run_sql', input: { connection: 'app_db', sql: 'SELECT 1' } },
        { name: 'run_sql', input: { sql: 'SELECT 2' } },
      ]),
    );
    expect(r.connections).toEqual(['app_db', 'finance']);
    expect(r.all).not.toContain('app_db');
  });

  it('reads the SQL saved on a dashboard widget (add and update)', () => {
    const r = extractReferencedModels(
      trace([
        { name: 'add_dashboard_widget', input: { type: 'kpi', query: 'SELECT COUNT(*) FROM reporting.marts.fact_x' } },
        {
          name: 'update_dashboard_widget',
          input: { widget_id: 'w', query: 'SELECT * FROM SEMANTIC_VIEW(CUBE_ACCOUNTS_DAILY DIMENSIONS DIM_DATE)' },
        },
      ]),
    );
    expect(r.sqlTables).toEqual(['fact_x']);
    expect(r.cubes).toEqual(['cube_accounts_daily']);
  });
  it('ignores a tool-backed dashboard widget with no query', () => {
    const r = extractReferencedModels(
      trace([{ name: 'add_dashboard_widget', input: { type: 'kpi', data_source: { kind: 'tool', tool: 'get_webinar_events' } } }]),
    );
    expect(r.all).toEqual([]);
  });
  it('captures FROM and JOIN tables and ignores aliases', () => {
    const r = extractReferencedModels(trace([sql('SELECT * FROM fact_x f JOIN dim_y d ON f.id = d.id')]));
    expect(r.sqlTables).toEqual(expect.arrayContaining(['fact_x', 'dim_y']));
  });
  it('captures SEMANTIC_VIEW cubes, not the function name', () => {
    const r = extractReferencedModels(
      trace([sql('SELECT * FROM SEMANTIC_VIEW(cube_accounts_daily DIMENSIONS DIM_SOURCE METRICS METRIC_ARR)')]),
    );
    expect(r.cubes).toContain('cube_accounts_daily');
    expect(r.sqlTables).not.toContain('semantic_view');
  });
  it('handles multiline / uppercase SEMANTIC_VIEW', () => {
    const r = extractReferencedModels(trace([sql('SELECT *\nFROM SEMANTIC_VIEW(\n  CUBE_ACCOUNTS_DAILY\n  DIMENSIONS DIM_SOURCE\n)')]));
    expect(r.cubes).toContain('cube_accounts_daily');
  });
  it('excludes CTE names but keeps the real underlying table', () => {
    const r = extractReferencedModels(trace([sql('WITH base AS (SELECT * FROM fact_x) SELECT * FROM base')]));
    expect(r.sqlTables).toContain('fact_x');
    expect(r.sqlTables).not.toContain('base');
  });
  it('excludes column-list CTEs', () => {
    const r = extractReferencedModels(trace([sql('WITH user_totals (a, b) AS (SELECT 1, 2 FROM fact_x) SELECT * FROM user_totals')]));
    expect(r.sqlTables).toContain('fact_x');
    expect(r.sqlTables).not.toContain('user_totals');
  });
  it('excludes WITH RECURSIVE CTE names (not the RECURSIVE keyword)', () => {
    const r = extractReferencedModels(
      trace([sql('WITH RECURSIVE tree AS (SELECT * FROM dim_org UNION ALL SELECT * FROM tree) SELECT * FROM tree')]),
    );
    expect(r.sqlTables).toContain('dim_org');
    expect(r.sqlTables).not.toContain('tree');
    expect(r.sqlTables).not.toContain('recursive');
  });
  it('captures a quoted / qualified SEMANTIC_VIEW cube', () => {
    const bare = extractReferencedModels(
      trace([sql('SELECT * FROM SEMANTIC_VIEW("REPORTING"."MARTS"."CUBE_ACCOUNTS_DAILY" METRICS METRIC_MRR)')]),
    );
    expect(bare.cubes).toContain('cube_accounts_daily');
    const mixed = extractReferencedModels(
      trace([sql('SELECT * FROM SEMANTIC_VIEW(reporting.marts."CUBE_ACCOUNTS_DAILY" METRICS METRIC_MRR)')]),
    );
    expect(mixed.cubes).toContain('cube_accounts_daily');
  });
  it('captures every table in a comma-separated FROM list (old-style join)', () => {
    const r = extractReferencedModels(
      trace([sql('SELECT * FROM dim_customers c, dim_account_status s WHERE c.customer_id = s.customer_id')]),
    );
    expect(r.sqlTables).toEqual(expect.arrayContaining(['dim_customers', 'dim_account_status']));
  });
  it('does not read a clause keyword as an alias that continues the table list', () => {
    const r = extractReferencedModels(trace([sql('SELECT a, b FROM fact_x GROUP BY a, b ORDER BY a, b')]));
    expect(r.sqlTables).toEqual(['fact_x']);
  });
  it('keeps a qualified table that shares its name with a CTE', () => {
    const r = extractReferencedModels(
      trace([
        sql(
          'WITH dim_account_status AS (SELECT * FROM reporting.marts.dim_account_status) SELECT * FROM dim_account_status',
        ),
      ]),
    );
    expect(r.sqlTables).toContain('dim_account_status');
  });
  it('ignores tokens inside line and block comments', () => {
    const r = extractReferencedModels(trace([sql('SELECT * FROM fact_x -- get tokens from their pool\n/* join them later */')]));
    expect(r.sqlTables).toEqual(['fact_x']);
  });
  it('ignores tokens inside string literals', () => {
    const r = extractReferencedModels(trace([sql("SELECT * FROM fact_x WHERE label = 'join dim_evil'")]));
    expect(r.sqlTables).toEqual(['fact_x']);
  });
  it('drops INFORMATION_SCHEMA / SHOW metadata objects', () => {
    const r = extractReferencedModels(trace([sql('SELECT COUNT(*) FROM INFORMATION_SCHEMA.TABLES')]));
    expect(r.sqlTables).not.toContain('tables');
    expect(r.sqlTables).toHaveLength(0);
  });
  it('drops SNOWFLAKE.ACCOUNT_USAGE diagnostic views', () => {
    const r = extractReferencedModels(
      trace([sql('SELECT * FROM fact_x JOIN SNOWFLAKE.ACCOUNT_USAGE.QUERY_HISTORY q ON q.id = fact_x.id')]),
    );
    expect(r.sqlTables).toContain('fact_x');
    expect(r.sqlTables).not.toContain('query_history');
  });
  it('does not misread a string literal containing /* as a block comment', () => {
    const r = extractReferencedModels(trace([sql("SELECT * FROM fact_x WHERE label = '/*' AND note = 'x'")]));
    expect(r.sqlTables).toEqual(['fact_x']);
  });
  it('ignores subqueries after FROM', () => {
    const r = extractReferencedModels(trace([sql('SELECT * FROM (SELECT 1) t')]));
    expect(r.sqlTables).toHaveLength(0);
  });
  it('strips db/schema prefixes from queried tables', () => {
    const r = extractReferencedModels(trace([sql('SELECT * FROM RAW.APP_EVENTS.PAGE_VIEW_TRANSACTIONS')]));
    expect(r.sqlTables).toContain('page_view_transactions');
  });
});

describe('extractReferencedModels — dbt + describe', () => {
  it('pulls the model name from a get_dbt_file path', () => {
    const r = extractReferencedModels(
      trace([{ name: 'get_dbt_file', input: { path: 'dbt_project/models/intermediate/int_billing__revenue_daily.sql' } }]),
    );
    expect(r.dbtModels).toContain('int_billing__revenue_daily');
  });
  it('pulls model-shaped tokens from a search_dbt_code query', () => {
    const r = extractReferencedModels(trace([{ name: 'search_dbt_code', input: { query: 'where is int_stripe__subscriptions defined' } }]));
    expect(r.dbtModels).toContain('int_stripe__subscriptions');
  });
  it('records describe_table targets', () => {
    const r = extractReferencedModels(trace([{ name: 'describe_table', input: { table: 'PROD.MARTS.FACT_CAMPAIGN_DAILY' } }]));
    expect(r.describedTables).toContain('fact_campaign_daily');
  });
});

describe('gradeRouting — partial-credit bands', () => {
  it('marts: primary hit via SQL → 1.0, no judge', () => {
    const g = gradeRouting(routing(['fact_campaign_daily'], 'marts'), { ...empty, sqlTables: ['fact_campaign_daily'], all: ['fact_campaign_daily'] });
    expect(g.grade.score).toBe(ROUTING_SCORE.PRIMARY_AUTHORITATIVE);
    expect(g.primaryHit).toBe(true);
    expect(g.needsJudge).toBe(false);
  });
  it('marts cube: primary hit via SEMANTIC_VIEW → 1.0', () => {
    const g = gradeRouting(routing(['cube_accounts_daily'], 'marts'), { ...empty, cubes: ['cube_accounts_daily'], all: ['cube_accounts_daily'] });
    expect(g.grade.score).toBe(ROUTING_SCORE.PRIMARY_AUTHORITATIVE);
  });
  it('reports the access path, and only hoists the primary when it was queried', () => {
    // The shape of table-routing-121: described the expected fact, answered from the cube.
    const describedOnly = gradeRouting(routing(['fact_usage_daily'], 'marts'), {
      ...empty,
      cubes: ['cube_usage_daily'],
      describedTables: ['fact_usage_daily'],
      all: ['cube_usage_daily', 'fact_usage_daily'],
    });
    expect(describedOnly.grade.score).toBe(ROUTING_SCORE.PRIMARY_WRONG_PATH);
    expect(describedOnly.primaryAccess).toBe('wrong-path');
    // routedTo / modalModel must show what it actually queried, not the touched primary.
    expect(describedOnly.referencedModels[0]).toBe('cube_usage_daily');

    const queried = gradeRouting(routing(['fact_usage_daily'], 'marts'), {
      ...empty,
      sqlTables: ['dim_users', 'fact_usage_daily'],
      all: ['dim_users', 'fact_usage_daily'],
    });
    expect(queried.primaryAccess).toBe('queried');
    expect(queried.referencedModels[0]).toBe('fact_usage_daily');

    expect(gradeRouting(routing(['fact_x'], 'marts'), empty).primaryAccess).toBe('none');
  });
  it('intermediate: primary reached via dbt tools → 1.0', () => {
    const g = gradeRouting(routing(['int_billing__revenue_daily'], 'intermediate'), { ...empty, dbtModels: ['int_billing__revenue_daily'], all: ['int_billing__revenue_daily'] });
    expect(g.grade.score).toBe(ROUTING_SCORE.PRIMARY_AUTHORITATIVE);
  });
  it('intermediate: querying the int_* directly is the wrong path → 0.7, judge', () => {
    const g = gradeRouting(routing(['int_x'], 'intermediate'), { ...empty, sqlTables: ['int_x'], all: ['int_x'] });
    expect(g.grade.score).toBe(ROUTING_SCORE.PRIMARY_WRONG_PATH);
    expect(g.primaryHit).toBe(true);
    expect(g.needsJudge).toBe(true);
  });
  it('marts: reading the dbt file but never querying → 0.7 (wrong path)', () => {
    const g = gradeRouting(routing(['fact_x'], 'marts'), { ...empty, dbtModels: ['fact_x'], all: ['fact_x'] });
    expect(g.grade.score).toBe(ROUTING_SCORE.PRIMARY_WRONG_PATH);
  });
  it('marts: describing the target but never querying it → 0.7 (weak signal, judge)', () => {
    const g = gradeRouting(routing(['fact_x'], 'marts'), { ...empty, describedTables: ['fact_x'], all: ['fact_x'] });
    expect(g.grade.score).toBe(ROUTING_SCORE.PRIMARY_WRONG_PATH);
    expect(g.needsJudge).toBe(true);
  });
  it('marts: describing then querying the target → 1.0 (query is authoritative)', () => {
    const g = gradeRouting(routing(['fact_x'], 'marts'), {
      ...empty,
      sqlTables: ['fact_x'],
      describedTables: ['fact_x'],
      all: ['fact_x'],
    });
    expect(g.grade.score).toBe(ROUTING_SCORE.PRIMARY_AUTHORITATIVE);
    expect(g.needsJudge).toBe(false);
  });
  it('secondary-only hit on authoritative signal → 0.5', () => {
    const g = gradeRouting(routing(['fact_a', 'fact_b'], 'marts'), { ...empty, sqlTables: ['fact_b'], all: ['fact_b'] });
    expect(g.grade.score).toBe(ROUTING_SCORE.SECONDARY_AUTHORITATIVE);
    expect(g.primaryHit).toBe(false);
    expect(g.secondaryHit).toBe(true);
  });
  it('secondary-only hit via wrong path → 0.35', () => {
    // Secondary mart reached by reading its dbt file instead of querying it.
    const g = gradeRouting(routing(['fact_a', 'fact_b'], 'marts'), { ...empty, dbtModels: ['fact_b'], all: ['fact_b'] });
    expect(g.grade.score).toBe(ROUTING_SCORE.SECONDARY_WRONG_PATH);
    expect(g.primaryHit).toBe(false);
    expect(g.secondaryHit).toBe(true);
    expect(g.needsJudge).toBe(true);
  });
  it('miss with some referenced model → 0.0 and needs judge', () => {
    const g = gradeRouting(routing(['fact_a'], 'marts'), { ...empty, sqlTables: ['fact_wrong'], all: ['fact_wrong'] });
    expect(g.grade.score).toBe(ROUTING_SCORE.MISS);
    expect(g.needsJudge).toBe(true);
  });
  it('miss with no referenced models → 0.0, no judge', () => {
    const g = gradeRouting(routing(['fact_a'], 'marts'), empty);
    expect(g.grade.score).toBe(ROUTING_SCORE.MISS);
    expect(g.needsJudge).toBe(false);
  });
  it('orders referencedModels with the matched expected table first', () => {
    const g = gradeRouting(routing(['fact_a'], 'marts'), { ...empty, sqlTables: ['other', 'fact_a'], all: ['other', 'fact_a'] });
    expect(g.referencedModels[0]).toBe('fact_a');
  });
});

describe('isQueryableExpected', () => {
  it('treats raw source tables and marts as queryable, dbt models as not', () => {
    expect(isQueryableExpected('source: helpdesk.tickets')).toBe(true);
    expect(isQueryableExpected('fact_campaign_daily')).toBe(true);
    expect(isQueryableExpected('cube_accounts_daily')).toBe(true);
    expect(isQueryableExpected('account_profiles_to_crm')).toBe(true); // un-prefixed reverse-ETL
    expect(isQueryableExpected('int_billing__revenue_daily')).toBe(false);
    expect(isQueryableExpected('stg_helpdesk__tickets')).toBe(false);
  });
});

describe('gradeRouting — accessible-data scoring (staging)', () => {
  const staging = routing(['stg_helpdesk__tickets', 'source: helpdesk.tickets'], 'staging');

  it('querying the raw source = full credit (it is the accessible data)', () => {
    const g = gradeRouting(staging, { ...empty, sqlTables: ['tickets'], all: ['tickets'] });
    expect(g.grade.score).toBe(ROUTING_SCORE.PRIMARY_AUTHORITATIVE);
    expect(g.primaryHit).toBe(true);
  });
  it('reading the staging dbt model = full credit', () => {
    const g = gradeRouting(staging, { ...empty, dbtModels: ['stg_helpdesk__tickets'], all: ['stg_helpdesk__tickets'] });
    expect(g.grade.score).toBe(ROUTING_SCORE.PRIMARY_AUTHORITATIVE);
  });
  it('routing to an unrelated mart = miss', () => {
    const g = gradeRouting(staging, { ...empty, sqlTables: ['fact_campaign_daily'], all: ['fact_campaign_daily'] });
    expect(g.grade.score).toBe(ROUTING_SCORE.MISS);
    expect(g.needsJudge).toBe(true);
  });
});
