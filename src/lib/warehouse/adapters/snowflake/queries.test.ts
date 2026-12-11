import { describe, it, expect, vi, afterEach } from 'vitest';
import { packReferenceSql } from '../../__fixtures__/pack-reference-sql';
import {
  assertObjectName,
  stringLiteral,
  describeTable,
  listTables,
  buildListObjectsSql,
  buildObjectLookupSql,
  mapDescribeRows,
  mapListObjectsRows,
  summarizeComment,
  filterRowsByPattern,
  parseObjectName,
  runQuery,
  validateReadOnlyQuery,
} from './queries';
import { QueryRefusedError } from '../../query-errors';

describe('validateReadOnlyQuery', () => {
  it('allows SELECT / WITH / SHOW / DESCRIBE / EXPLAIN', () => {
    expect(validateReadOnlyQuery('SELECT * FROM t')).toBe(true);
    expect(validateReadOnlyQuery('  with x as (select 1) select * from x')).toBe(true);
    expect(validateReadOnlyQuery('SHOW TABLES')).toBe(true);
    expect(validateReadOnlyQuery('DESCRIBE TABLE t')).toBe(true);
    expect(validateReadOnlyQuery('EXPLAIN SELECT 1')).toBe(true);
  });

  it('blocks mutations and DDL', () => {
    for (const sql of [
      'INSERT INTO t VALUES (1)',
      'UPDATE t SET a = 1',
      'DELETE FROM t',
      'DROP TABLE t',
      'CREATE TABLE t (a int)',
      'ALTER TABLE t ADD COLUMN b int',
      'TRUNCATE TABLE t',
      'MERGE INTO t USING s ON t.id = s.id',
      'GRANT SELECT ON t TO r',
    ]) {
      expect(validateReadOnlyQuery(sql), sql).toBe(false);
    }
  });

  it('blocks a mutation smuggled after a leading SELECT', () => {
    expect(validateReadOnlyQuery('SELECT 1; DROP TABLE t')).toBe(false);
  });
});

describe('validateReadOnlyQuery with leading comments', () => {
  it('accepts a query documented with a line comment', () => {
    expect(validateReadOnlyQuery('-- what this does\nWITH a AS (SELECT 1) SELECT * FROM a')).toBe(true);
  });

  it('accepts stacked line comments and a block comment', () => {
    expect(validateReadOnlyQuery('-- one\n-- two\n/* three */\nSELECT 1')).toBe(true);
  });

  it('still rejects a commented non-select', () => {
    expect(validateReadOnlyQuery('-- sneaky\nDROP TABLE t')).toBe(false);
  });

  it('rejects a query that is only comments', () => {
    expect(validateReadOnlyQuery('-- nothing here')).toBe(false);
    expect(validateReadOnlyQuery('/* unterminated')).toBe(false);
  });
});

describe('validateReadOnlyQuery hardening', () => {
  afterEach(() => vi.restoreAllMocks());
  const quiet = () => vi.spyOn(console, 'warn').mockImplementation(() => {});

  it('rejects a second statement however it is joined or hidden', () => {
    quiet();
    for (const sql of [
      'SELECT 1; DROP TABLE x',
      'SELECT 1;DELETE FROM x',
      'SELECT 1;\nSELECT 2',
      'SELECT 1 /* ; */; /* x */ DELETE FROM x',
      'SELECT 1 -- note\n; DELETE FROM x',
      'SELECT 1 /*x*/;/*x*/DROP/**/TABLE x',
      "SELECT 'a\\''; DROP TABLE x --'",
    ]) {
      expect(validateReadOnlyQuery(sql), sql).toBe(false);
    }
  });

  it('allows one statement with a trailing semicolon', () => {
    expect(validateReadOnlyQuery('SELECT 1;')).toBe(true);
    expect(validateReadOnlyQuery('SELECT 1;  \n -- done\n')).toBe(true);
  });

  it('ignores ; and keywords inside literals, identifiers and comments', () => {
    for (const sql of [
      "SELECT 'a;b' AS x",
      "SELECT 'DROP TABLE x; DELETE FROM y' AS note",
      "SELECT 'it''s; DROP ' AS x",
      "SELECT 'it\\'s; DROP ' AS x",
      'SELECT "weird;DROP col" FROM t',
      'SELECT $$a; DROP TABLE x$$ AS x',
      'SELECT 1 -- then DROP TABLE x; DELETE FROM y',
      'SELECT 1 /* DROP TABLE x; */',
      'SELECT 1 // DROP TABLE x;',
    ]) {
      expect(validateReadOnlyQuery(sql), sql).toBe(true);
    }
  });

  it('rejects unterminated literals and comments', () => {
    expect(validateReadOnlyQuery("SELECT 'open")).toBe(false);
    expect(validateReadOnlyQuery('SELECT "open')).toBe(false);
    expect(validateReadOnlyQuery('SELECT $$open')).toBe(false);
    expect(validateReadOnlyQuery('SELECT 1 /* open')).toBe(false);
  });

  it('rejects a line comment ended by a line break other than \\n', () => {
    for (const sql of [
      'SELECT 1 -- comment\r->> DELETE FROM t',
      'SELECT * FROM t SAMPLE (10) -- x\r; DROP TABLE t',
      'SELECT 1 // c\rDELETE FROM t',
      'SELECT 1 -- c\u2028; DROP TABLE t',
      'SELECT 1 -- c\u2029DELETE FROM t',
      'SELECT 1 -- c\u0085DELETE FROM t',
      'SELECT 1 -- c\vDELETE FROM t',
      'SELECT 1 -- c\fDELETE FROM t',
      // Ending the comment at \r instead would open a literal at the ' and hide the DELETE.
      "SELECT 1 -- a\r' \n DELETE FROM t --'",
    ]) {
      expect(validateReadOnlyQuery(sql), JSON.stringify(sql)).toBe(false);
    }
  });

  it('rejects $$ glued to a number or $-variable', () => {
    for (const sql of [
      'SELECT 1$$ -- $$; DELETE FROM t',
      'SELECT $1$$ -- $$ DELETE FROM t',
      'SELECT 1$$x$$',
    ]) {
      expect(validateReadOnlyQuery(sql), sql).toBe(false);
    }
  });

  it('treats $$ inside an identifier as code', () => {
    expect(validateReadOnlyQuery('SELECT A$$B FROM t')).toBe(true);
    expect(validateReadOnlyQuery('SELECT T1$$X FROM t')).toBe(true);
  });

  it('accepts line comments in CRLF text', () => {
    expect(validateReadOnlyQuery('SELECT a -- note\r\nFROM t\r\nWHERE b = 1')).toBe(true);
    expect(validateReadOnlyQuery('-- one\r\n// two\r\nSELECT 1\r\n')).toBe(true);
  });

  it('rejects keywords glued to quotes, parens and $$ strings', () => {
    quiet();
    for (const sql of [
      'WITH "p" AS PROCEDURE() RETURNS INT LANGUAGE SQL AS $$ BEGIN DELETE FROM t; RETURN 1; END $$ CALL"p"()',
      'SELECT $$x$$ CALL"p"()',
      'SELECT $$x$$CALL p()',
      'WITH x AS (SELECT 1)DELETE FROM t',
      'WITH x AS (SELECT 1)INSERT INTO t SELECT 1',
      'SELECT 1 FROM t)TRUNCATE"t"',
      'SELECT 1 FROM "t"GET@~ file:///tmp',
      'SELECT 1 FROM "t"UPDATE"t" SET a=1',
      'SELECT 1 FROM "t"DROP"t"',
      'SELECT 1 FROM "t"MERGE"t"',
    ]) {
      expect(validateReadOnlyQuery(sql), sql).toBe(false);
    }
  });

  it('allows same-named functions, paths and columns containing a keyword', () => {
    quiet();
    for (const sql of [
      'SELECT GET(arr, 0) FROM t',
      "SELECT INSERT('abc', 1, 1, 'z')",
      'SELECT TRUNCATE(x, 2) FROM t',
      'SELECT t.update FROM t',
      'SELECT v:delete::string FROM t',
      'SELECT calls, description, updated_at, "DELETED", get_path(v, \'a\'), array_insert(a, 0, 1), object_delete(o, \'k\') FROM t',
    ]) {
      expect(validateReadOnlyQuery(sql), sql).toBe(true);
    }
  });

  it('rejects the ->> flow operator and anonymous procedures', () => {
    quiet();
    for (const sql of [
      'SELECT 1 ->>DELETE FROM t',
      'SELECT 1 ->> USE ROLE ACCOUNTADMIN',
      'SHOW TABLES ->>DROP TABLE t',
      'SELECT 1 ->> REMOVE @~/x',
      'SELECT 1 ->> SET x = 1',
      'WITH p AS PROCEDURE() RETURNS INT LANGUAGE SQL AS \'BEGIN RETURN 1; END\' SELECT 1',
      'with p as procedure () returns int language sql as $$ begin return 1; end $$ select 1',
    ]) {
      expect(validateReadOnlyQuery(sql), sql).toBe(false);
    }
  });

  it('allows ->> inside a literal and lambdas', () => {
    quiet();
    expect(validateReadOnlyQuery("SELECT 'a->>b' AS x")).toBe(true);
    expect(validateReadOnlyQuery('SELECT "a->>b" FROM t')).toBe(true);
    expect(validateReadOnlyQuery('SELECT FILTER(arr, a -> a > 1) FROM t')).toBe(true);
  });

  it('rejects DML inside or after a CTE', () => {
    quiet();
    expect(validateReadOnlyQuery('WITH x AS (SELECT 1 AS id) DELETE FROM t WHERE id IN (SELECT id FROM x)')).toBe(false);
    expect(validateReadOnlyQuery('WITH x AS (SELECT 1) INSERT INTO t SELECT * FROM x')).toBe(false);
  });

  it('rejects statements the parser classifies as writes', () => {
    expect(validateReadOnlyQuery('SELECT * INTO t2 FROM t')).toBe(false);
  });

  it('allows typical Snowflake queries', () => {
    const warn = quiet();
    for (const sql of [
      'SELECT user_id, plan FROM subs QUALIFY ROW_NUMBER() OVER (PARTITION BY user_id ORDER BY created_at DESC) = 1',
      'SELECT * FROM SEMANTIC_VIEW(marts.cube_accounts_daily DIMENSIONS customers.country_code METRICS metrics.metric_arr)',
      'SELECT payload:user.id::string AS user_id, a:b::string FROM events',
      'SELECT f.value::string AS tag FROM t, LATERAL FLATTEN(input => t.tags) f',
      "SELECT DATE_TRUNC('month', created_at) AS m, COUNT(*) FROM users WHERE email ILIKE '%@example.com' GROUP BY 1",
      "SELECT * FROM t WHERE name ILIKE ANY ('%a%', '%b%')",
      'SELECT * FROM t WHERE a = ? AND b IN (?, ?)',
    ]) {
      expect(validateReadOnlyQuery(sql), sql).toBe(true);
    }
    // The parser checks every one, SEMANTIC_VIEW included (as a subquery, semantic-view.ts).
    expect(warn).not.toHaveBeenCalled();
  });

  it('accepts every reference query and join example the public packs ship', () => {
    const warn = quiet();
    const sqls = packReferenceSql();
    expect(sqls.length).toBeGreaterThanOrEqual(6);
    for (const sql of sqls) {
      expect(validateReadOnlyQuery(sql), sql).toBe(true);
    }
    // Parser fallbacks are fine (they still pass the keyword checks), but most
    // reference SQL should be checked by the parser.
    expect(warn.mock.calls.length).toBeLessThan(sqls.length / 2);
  });

  it('logs a parser fallback without the query', () => {
    const warn = quiet();
    const sql = `SELECT * FROM SEMANTIC_VIEW(DIMENSIONS d.x) WHERE x = '${'y'.repeat(500)}'`;
    expect(validateReadOnlyQuery(sql)).toBe(true);
    expect(warn).toHaveBeenCalledTimes(1);
    expect(String(warn.mock.calls[0][0])).not.toContain('yyy');
  });
});

type ExecuteOptions = {
  sqlText: string;
  complete: (err: Error | null, stmt?: unknown, rows?: unknown[]) => void;
};

/**
 * A connection answering every statement with `rows`, whole in `complete`, as
 * the SDK does; `statementFails` fails the statement itself. As in the SDK,
 * `complete` runs after execute returns, outside the caller's promise.
 */
function fakeConnection(rows: Record<string, unknown>[] = [], { statementFails }: { statementFails?: Error } = {}) {
  const answer = (options: ExecuteOptions) => {
    if (statementFails) return options.complete(statementFails);
    const stmt = { getColumns: () => Object.keys(rows[0] ?? {}).map((name) => ({ getName: () => name })) };
    options.complete(null, stmt, rows);
  };
  const execute = vi.fn((options: ExecuteOptions) => queueMicrotask(() => answer(options)));
  return { connection: { execute } as unknown as Parameters<typeof runQuery>[0], execute };
}

const rowsOf = (n: number) => Array.from({ length: n }, (_, i) => ({ ID: i }));

// The health check and the eval harness's reference SQL; every other query runs on SnowflakeClient.runQuery.
describe('runQuery', () => {
  it('sends the SQL as written and returns every row and the columns, whatever LIMIT it carries', async () => {
    const { connection, execute } = fakeConnection(rowsOf(5));
    const sql = 'SELECT * FROM big LIMIT 100000000 -- all of it';
    const result = await runQuery(connection, sql);
    expect(execute.mock.calls.map(([o]) => o.sqlText)).toEqual([sql]);
    expect(result).toMatchObject({ columns: ['ID'], rows: rowsOf(5), rowCount: 5 });
  });

  it('rejects when Snowflake fails the statement', async () => {
    const { connection } = fakeConnection([], { statementFails: new Error('SQL compilation error') });
    await expect(runQuery(connection, 'SELECT * FROM t')).rejects.toThrow('Query execution failed: SQL compilation error');
  });

  it('refuses SQL that is not read-only without running it', async () => {
    const { connection, execute } = fakeConnection();
    const refusal = runQuery(connection, 'DELETE FROM t');
    await expect(refusal).rejects.toBeInstanceOf(QueryRefusedError);
    await expect(refusal).rejects.toThrow('Only one read-only statement is allowed: it starts with DELETE; it must start with SELECT, WITH, SHOW, DESCRIBE, DESC, EXPLAIN');
    expect(execute).not.toHaveBeenCalled();
  });
});

describe('buildListObjectsSql', () => {
  it('lists every object in the current database by default', () => {
    expect(buildListObjectsSql()).toBe('SHOW OBJECTS IN DATABASE');
  });

  it('scopes to a schema', () => {
    expect(buildListObjectsSql('REPORTING.REVERSE_ETL')).toBe('SHOW OBJECTS IN SCHEMA REPORTING.REVERSE_ETL');
  });

  it('puts LIKE before IN (Snowflake grammar; the reverse is a syntax error)', () => {
    expect(buildListObjectsSql(undefined, '%crm%')).toBe("SHOW OBJECTS LIKE '%crm%' IN DATABASE");
    expect(buildListObjectsSql('MARTS', '%HUBSPOT%')).toBe("SHOW OBJECTS LIKE '%HUBSPOT%' IN SCHEMA MARTS");
  });

  it('builds the matching SHOW SEMANTIC VIEWS scope', () => {
    expect(buildListObjectsSql('MARTS', '%CUBE%', 'SHOW SEMANTIC VIEWS')).toBe(
      "SHOW SEMANTIC VIEWS LIKE '%CUBE%' IN SCHEMA MARTS"
    );
    expect(buildListObjectsSql(undefined, undefined, 'SHOW SEMANTIC VIEWS')).toBe('SHOW SEMANTIC VIEWS IN DATABASE');
  });

  it('escapes single quotes in the pattern', () => {
    expect(buildListObjectsSql(undefined, "o'brien%")).toBe("SHOW OBJECTS LIKE 'o''brien%' IN DATABASE");
  });
});

describe('mapListObjectsRows', () => {
  const row = (name: string, schema: string, kind: string, rows: number) => ({
    name, schema_name: schema, database_name: 'REPORTING', kind, rows,
  });

  it('keeps tables and views, tagging each with object_type', () => {
    const out = mapListObjectsRows([
      row('DIM_USERS', 'MARTS', 'TABLE', 42),
      row('ACCOUNT_PROFILES_TO_CRM', 'REVERSE_ETL', 'VIEW', 0),
    ]);
    expect(out.map((o) => [o.table_name, o.object_type])).toEqual([
      ['DIM_USERS', 'TABLE'],
      ['ACCOUNT_PROFILES_TO_CRM', 'VIEW'],
    ]);
  });

  it('returns a one-sentence description from the table comment', () => {
    const [out] = mapListObjectsRows([
      { ...row('DIM_DATES', 'MARTS', 'TABLE', 1), comment: 'Enhanced date dimension: one row per day. Week attributes are ISO-8601.' },
    ]);
    expect(out.description).toBe('Enhanced date dimension: one row per day.');
  });

  it('reports row_count for tables only (views have no storage)', () => {
    const [table, view] = mapListObjectsRows([
      row('DIM_USERS', 'MARTS', 'TABLE', 42),
      row('CUBE_ACCOUNTS_DAILY', 'MARTS', 'VIEW', 0),
    ]);
    expect(table.row_count).toBe(42);
    expect(view.row_count).toBeUndefined();
  });

  it('drops INFORMATION_SCHEMA system views', () => {
    const out = mapListObjectsRows([
      row('TABLES', 'INFORMATION_SCHEMA', 'VIEW', 0),
      row('DIM_USERS', 'MARTS', 'TABLE', 1),
    ]);
    expect(out.map((o) => o.table_name)).toEqual(['DIM_USERS']);
  });
});

describe('mapListObjectsRows with semantic views', () => {
  it('relabels SHOW OBJECTS "VIEW" rows that SHOW SEMANTIC VIEWS also returns', () => {
    const objects = [
      { name: 'CUBE_ACCOUNTS_DAILY', schema_name: 'MARTS', database_name: 'REPORTING', kind: 'VIEW', rows: 0 },
      { name: 'FACT_COMPANY_EVENTS', schema_name: 'MARTS', database_name: 'REPORTING', kind: 'VIEW', rows: 0 },
      // Same name in another schema is a different object.
      { name: 'CUBE_ACCOUNTS_DAILY', schema_name: 'SANDBOX', database_name: 'REPORTING', kind: 'VIEW', rows: 0 },
    ];
    const semantic = [{ name: 'CUBE_ACCOUNTS_DAILY', schema_name: 'MARTS', database_name: 'REPORTING' }];
    expect(mapListObjectsRows(objects, semantic).map((o) => [o.table_schema, o.object_type])).toEqual([
      ['MARTS', 'SEMANTIC_VIEW'],
      ['MARTS', 'VIEW'],
      ['SANDBOX', 'VIEW'],
    ]);
    expect(mapListObjectsRows(objects, semantic)[0].row_count).toBeUndefined();
  });
});

describe('parseObjectName', () => {
  it('upper-cases unquoted parts and splits off the schema scope', () => {
    expect(parseObjectName('dim_users')).toEqual({ name: 'DIM_USERS', scope: undefined });
    expect(parseObjectName('finance.fact_x')).toEqual({ name: 'FACT_X', scope: '"FINANCE"' });
    expect(parseObjectName('reporting.marts.cube_accounts_daily')).toEqual({
      name: 'CUBE_ACCOUNTS_DAILY',
      scope: '"REPORTING"."MARTS"',
    });
  });

  it('keeps the case of quoted identifiers, dots included', () => {
    expect(parseObjectName('MARTS."Mixed.Case"')).toEqual({ name: 'Mixed.Case', scope: '"MARTS"' });
  });
});

describe('buildObjectLookupSql', () => {
  it('scopes to the schema when the name is qualified', () => {
    expect(buildObjectLookupSql('SHOW OBJECTS', parseObjectName('finance.fact_x'))).toBe(
      `SHOW OBJECTS LIKE 'FACT_X' IN SCHEMA "FINANCE"`
    );
  });

  it('scopes a bare name to the current schema, as DESCRIBE does, not the whole database', () => {
    expect(buildObjectLookupSql('SHOW SEMANTIC VIEWS', parseObjectName('cube_accounts_daily'))).toBe(
      "SHOW SEMANTIC VIEWS LIKE 'CUBE_ACCOUNTS_DAILY' IN SCHEMA"
    );
  });

  it('escapes single quotes', () => {
    expect(buildObjectLookupSql('SHOW OBJECTS', { name: "O'BRIEN" })).toBe("SHOW OBJECTS LIKE 'O''BRIEN' IN SCHEMA");
  });
});

describe('mapDescribeRows', () => {
  it('maps DESCRIBE TABLE / VIEW rows one per column', () => {
    const rows = [{ name: 'REPORT_MONTH', type: 'DATE', 'null?': 'Y', default: null, comment: 'Month' }];
    const expected = [
      { column_name: 'REPORT_MONTH', data_type: 'DATE', is_nullable: true, column_default: null, comment: 'Month' },
    ];
    expect(mapDescribeRows(rows, 'TABLE')).toEqual(expected);
    expect(mapDescribeRows(rows, 'VIEW')).toEqual(expected);
  });

  it('folds DESCRIBE SEMANTIC VIEW property rows into one column per dimension/metric/fact', () => {
    const prop = (object_kind: string | null, object_name: string | null, parent_entity: string | null, property: string, property_value: string) =>
      ({ object_kind, object_name, parent_entity, property, property_value });
    const columns = mapDescribeRows(
      [
        prop(null, null, null, 'COMMENT', 'Customer cube'),
        prop('TABLE', 'CUSTOMERS', null, 'BASE_TABLE_NAME', 'DIM_CUSTOMERS'),
        prop('RELATIONSHIP', 'CUST_TO_METRICS', 'METRICS', 'REF_TABLE', 'CUSTOMERS'),
        prop('DIMENSION', 'DIM_COUNTRY_CODE', 'CUSTOMERS', 'EXPRESSION', 'CUSTOMERS.COUNTRY_CODE'),
        prop('DIMENSION', 'DIM_COUNTRY_CODE', 'CUSTOMERS', 'DATA_TYPE', 'VARCHAR(2)'),
        prop('DIMENSION', 'DIM_COUNTRY_CODE', 'CUSTOMERS', 'COMMENT', 'Country'),
        prop('METRIC', 'METRIC_ARR', 'METRICS', 'DATA_TYPE', 'NUMBER(38,2)'),
        prop('METRIC', 'METRIC_ARR', 'METRICS', 'COMMENT', ''),
        prop('FACT', 'FACT_MRR', 'METRICS', 'DATA_TYPE', 'NUMBER(38,2)'),
        prop('DERIVED_METRIC', 'METRIC_TOTAL_ARR', null, 'DATA_TYPE', 'NUMBER(38,2)'),
      ],
      'SEMANTIC_VIEW'
    );
    expect(columns.map((c) => [c.column_name, c.semantic_role, c.data_type, c.comment, c.logical_table])).toEqual([
      ['DIM_COUNTRY_CODE', 'dimension', 'VARCHAR(2)', 'Country', 'CUSTOMERS'],
      ['METRIC_ARR', 'metric', 'NUMBER(38,2)', null, 'METRICS'],
      ['FACT_MRR', 'fact', 'NUMBER(38,2)', null, 'METRICS'],
      ['METRIC_TOTAL_ARR', 'metric', 'NUMBER(38,2)', null, undefined],
    ]);
  });
});

describe('summarizeComment', () => {
  it('is undefined for empty or missing comments', () => {
    expect(summarizeComment(null)).toBeUndefined();
    expect(summarizeComment('  ')).toBeUndefined();
  });

  it('caps a long unpunctuated comment at 200 chars', () => {
    const out = summarizeComment('x'.repeat(500))!;
    expect(out.length).toBe(200);
    expect(out.endsWith('…')).toBe(true);
  });

  it('keeps just the first sentence when there is no "Use for:" line', () => {
    expect(summarizeComment('Daily fact table of token usage per member. One row per member and day.')).toBe(
      'Daily fact table of token usage per member.',
    );
  });

  it('appends the "Use for:" line, stopping at the next labelled section', () => {
    // Shape of a real dbt model COMMENT.
    const comment =
      'Allocation-grain lookup table for credit buckets. One row per bucket_id.\n\nIMPORTANT: purchase includes free grants. ' +
      'Use for: per-bucket allocation, usage and remaining balance by user or organization and bucket_kind. ' +
      'Not for: consumption over time. See also: fact_credit_usage_daily.';
    expect(summarizeComment(comment)).toBe(
      'Allocation-grain lookup table for credit buckets. Use for: per-bucket allocation, usage and remaining balance by user or organization and bucket_kind.',
    );
  });

  it('caps the combined summary at 400 chars', () => {
    const out = summarizeComment(`A table. Use for: ${'y'.repeat(600)}`)!;
    expect(out.length).toBe(400);
    expect(out.startsWith('A table. Use for: y')).toBe(true);
    expect(out.endsWith('…')).toBe(true);
  });

  it('does not repeat a "Use for:" that is already in the first sentence', () => {
    expect(summarizeComment('Use for: weekly cohort retention. Grain: cohort x week.')).toBe('Use for: weekly cohort retention.');
  });
});

describe('filterRowsByPattern', () => {
  const rows = [
    { name: 'FACT_ROAS_BY_COUNTRY_DAILY', comment: 'Country-level CAC and ROAS, joining ad spend by country to conversions.' },
    { name: 'FACT_SPEND_BY_COUNTRY_DAILY', comment: 'Daily ad spend broken out by country.' },
    { name: 'DIM_COUNTRY', comment: 'Geographic reference dimension.' },
    { name: 'FACT_KEYWORD_RANKS_DAILY', comment: null },
  ];
  const names = (pattern: string) => filterRowsByPattern(rows, pattern).map((r) => r['name']);

  it('still matches object names with LIKE semantics, case-insensitively', () => {
    expect(names('%keyword%')).toEqual(['FACT_KEYWORD_RANKS_DAILY']);
    expect(names('dim_country')).toEqual(['DIM_COUNTRY']);
  });

  it('also finds objects whose description contains the pattern', () => {
    // "spend" is not in FACT_ROAS_BY_COUNTRY_DAILY's name, only in its description.
    expect(names('%spend%')).toEqual(['FACT_ROAS_BY_COUNTRY_DAILY', 'FACT_SPEND_BY_COUNTRY_DAILY']);
  });

  it('treats a bare word as a substring of the description but an exact match on the name', () => {
    expect(names('roas')).toEqual(['FACT_ROAS_BY_COUNTRY_DAILY']);
    // 'country' is not DIM_COUNTRY's exact name and not in its description, so it is excluded.
    expect(names('country')).toEqual(['FACT_ROAS_BY_COUNTRY_DAILY', 'FACT_SPEND_BY_COUNTRY_DAILY']);
  });

  it('does not treat regex metacharacters in the pattern specially', () => {
    expect(names('a.b')).toEqual([]);
    expect(names('(')).toEqual([]);
  });
});

describe('assertObjectName', () => {
  it.each(['MARTS', 'reporting.marts', 'REPORTING.MARTS.DIM_USERS', 'MARTS."Mixed.Case"', '  dim_users  ', 'A$B'])('accepts %j', (name) => {
    expect(assertObjectName(name, 'table name')).toBe(name.trim());
  });

  it.each(['PUBLIC ->> USE SCHEMA X', 'PUBLIC ->> SELECT 1', 'a; DROP TABLE b', 'a b', 'a.b.c.d', '"x"y', '', '1abc', 'a..b', "a'b", '"x\\\' ->> SELECT 1 --"', '"a\'b"', '"a\\\\b"'])('rejects %j', (name) => {
    expect(() => assertObjectName(name, 'table name')).toThrow(/^Invalid table name/);
  });

  it('limits a schema to database.schema', () => {
    expect(assertObjectName('REPORTING.MARTS', 'schema', 2)).toBe('REPORTING.MARTS');
    expect(() => assertObjectName('REPORTING.MARTS.X', 'schema', 2)).toThrow(/^Invalid schema/);
  });
});

describe('list_tables and describe_table never send a non-name to Snowflake', () => {
  const connection = () => ({ execute: vi.fn() }) as unknown as Parameters<typeof listTables>[0];

  it('listTables refuses a schema that carries another statement', async () => {
    const conn = connection();
    await expect(listTables(conn, 'PUBLIC ->> USE SCHEMA X')).rejects.toThrow(/^Invalid schema/);
    expect((conn as unknown as { execute: ReturnType<typeof vi.fn> }).execute).not.toHaveBeenCalled();
  });

  it('describeTable refuses a table name that carries another statement', async () => {
    const conn = connection();
    await expect(describeTable(conn, 'DIM_USERS ->> USE SCHEMA X', true)).rejects.toThrow(/^Invalid table name/);
    expect((conn as unknown as { execute: ReturnType<typeof vi.fn> }).execute).not.toHaveBeenCalled();
  });
});

describe('stringLiteral', () => {
  // Snowflake reads \ as an escape inside '...': with only ' doubled, x\' ->> SELECT 1 --
  // closed the literal and ran SELECT 1 as a second statement (checked against Snowflake).
  it.each([
    ['plain', "'plain'"],
    ["o'brien%", "'o''brien%'"],
    ['a\\b', "'a\\\\b'"],
    ["x\\' ->> SELECT 1 --", "'x\\\\'' ->> SELECT 1 --'"],
  ])('quotes %j as %s', (value, literal) => {
    expect(stringLiteral(value)).toBe(literal);
  });

  it('is used for SHOW ... LIKE patterns', () => {
    expect(buildListObjectsSql('MARTS', "a\\'b%")).toBe("SHOW OBJECTS LIKE 'a\\\\''b%' IN SCHEMA MARTS");
    expect(buildObjectLookupSql('SHOW OBJECTS', { name: "X\\'Y" })).toBe("SHOW OBJECTS LIKE 'X\\\\''Y' IN SCHEMA");
  });
});
