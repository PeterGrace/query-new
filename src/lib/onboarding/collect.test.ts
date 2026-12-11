import { afterEach, describe, expect, it, vi } from 'vitest';
import { validateReadOnlyQuery } from '@/lib/warehouse/adapters/snowflake/queries';
import { acmeWarehouse } from './__fixtures__/acme';
import { collectWarehouseMetadata, looksCategorical, mapSemanticViewDescription, quoteIdent, quoteLiteral } from './collect';
import { skipsColumns } from './draft';

vi.mock('@/lib/warehouse/adapters/snowflake/queries', async (importOriginal) => {
  const actual = await importOriginal<typeof import('@/lib/warehouse/adapters/snowflake/queries')>();
  return { ...actual, validateReadOnlyQuery: vi.fn(actual.validateReadOnlyQuery) };
});

afterEach(() => vi.mocked(validateReadOnlyQuery).mockRestore?.());

describe('collectWarehouseMetadata', () => {
  it('reads schemas, tables, columns, semantic views and low-cardinality profiles', async () => {
    const { run, statements } = acmeWarehouse();
    const metadata = await collectWarehouseMetadata(run, { skipColumnsOf: skipsColumns });

    expect(metadata.database).toBe('ANALYTICS');
    expect(metadata.defaultSchema).toBe('MARTS');
    expect(metadata.schemas.map((s) => s.name)).not.toContain('INFORMATION_SCHEMA');
    expect(metadata.schemas.find((s) => s.name === 'MARTS')?.comment).toBe('Reporting tables built by dbt');
    expect(metadata.tables).toHaveLength(10);
    const orders = metadata.tables.find((t) => t.schema === 'MARTS' && t.name === 'FCT_ORDERS')!;
    expect(orders).toMatchObject({ type: 'BASE TABLE', rowCount: 1_200_000, comment: 'One row per order line.' });
    expect(orders.columns.map((c) => c.name)).toEqual(['ORDER_ID', 'CUSTOMER_ID', 'AMOUNT']);
    expect(metadata.tables.find((t) => t.name === 'SV_REVENUE')?.rowCount).toBeNull();

    expect(metadata.semanticViews).toHaveLength(1);
    const view = metadata.semanticViews[0];
    expect(view).toMatchObject({ schema: 'MARTS', name: 'SV_REVENUE', comment: 'Order revenue by channel, currency and customer region' });
    expect(view.tables).toEqual([
      { name: 'ORDERS', baseTable: 'ANALYTICS.MARTS.FCT_ORDERS' },
      { name: 'CUSTOMERS', baseTable: 'ANALYTICS.MARTS.DIM_CUSTOMERS' },
    ]);
    expect(view.metrics.map((m) => m.name)).toEqual(['GROSS_REVENUE', 'NEW_CUSTOMERS', 'ACTIVE_CUSTOMERS']);

    // REGION has 25 values (over the limit), CUSTOMER_ID and ORDER_DATE are not categorical.
    expect(metadata.profiles).toEqual([
      { semanticView: 'ANALYTICS.MARTS.SV_REVENUE', table: 'ORDERS', dimension: 'ORDER_CHANNEL', values: ['store', 'web'] },
      { semanticView: 'ANALYTICS.MARTS.SV_REVENUE', table: 'ORDERS', dimension: 'CURRENCY', values: ['EUR', 'USD'] },
    ]);
    expect(statements.filter((s) => s.includes('SEMANTIC_VIEW('))).toHaveLength(3);
    expect(statements).toContain('SELECT * FROM SEMANTIC_VIEW("ANALYTICS"."MARTS"."SV_REVENUE" DIMENSIONS "ORDERS"."ORDER_CHANNEL") LIMIT 21');
    expect(metadata.notes).toEqual([]);
    expect(metadata.queries).toBe(statements.length);
  });

  it('runs every statement through the read-only guard and only metadata statements besides profiles', async () => {
    const { run, statements } = acmeWarehouse();
    await collectWarehouseMetadata(run);
    for (const sql of statements) {
      expect(validateReadOnlyQuery).toHaveBeenCalledWith(sql);
      expect(sql).toMatch(/^(SELECT CURRENT_DATABASE\(\)|SHOW |DESCRIBE SEMANTIC VIEW |SELECT .* FROM "ANALYTICS"\.INFORMATION_SCHEMA\.|SELECT \* FROM SEMANTIC_VIEW\()/);
    }
  });

  it('refuses a statement the guard rejects', async () => {
    vi.mocked(validateReadOnlyQuery).mockImplementation((sql) => !sql.startsWith('SHOW SCHEMAS'));
    const { run, statements } = acmeWarehouse();
    await expect(collectWarehouseMetadata(run)).rejects.toThrow('Refused a statement that is not read-only: SHOW SCHEMAS');
    expect(statements.some((s) => s.startsWith('SHOW SCHEMAS'))).toBe(false);
  });

  it('does not read the columns of skipped schemas', async () => {
    const { run, statements } = acmeWarehouse();
    await collectWarehouseMetadata(run, { skipColumnsOf: skipsColumns });
    const columns = statements.find((s) => s.includes('INFORMATION_SCHEMA.COLUMNS'))!;
    expect(columns).toContain("'MARTS'");
    expect(columns).not.toContain('DBT_JSMITH');
    expect(columns).not.toContain('SANDBOX');
    expect(columns).not.toContain('RAW_SHOPIFY');
  });

  it('caps tables and columns and says so', async () => {
    const { run } = acmeWarehouse();
    const metadata = await collectWarehouseMetadata(run, { limits: { maxTables: 3, maxColumns: 1 } });
    expect(metadata.tables).toHaveLength(3);
    expect(metadata.tables.flatMap((t) => t.columns)).toHaveLength(1);
    expect(metadata.notes).toEqual([
      'Only the first 3 tables (by schema and name) were read.',
      'Only the first 1 columns were read; later tables have none listed.',
    ]);
  });

  it('stops early at the query budget, keeping what it has', async () => {
    const { run, statements } = acmeWarehouse();
    // 6 metadata statements, then 1 of the 3 profiles.
    const metadata = await collectWarehouseMetadata(run, { limits: { maxQueries: 7 } });
    expect(statements).toHaveLength(7);
    expect(metadata.semanticViews).toHaveLength(1);
    expect(metadata.profiles.map((p) => p.dimension)).toEqual(['ORDER_CHANNEL']);
    expect(metadata.notes).toEqual(['Collection stopped early: the query budget (7) was used up.']);
  });

  it('stops early at the time budget', async () => {
    let clock = 0;
    const { run, statements } = acmeWarehouse();
    const timed = async (sql: string) => {
      clock += 1_000;
      return run(sql);
    };
    const metadata = await collectWarehouseMetadata(timed, { limits: { timeoutMs: 4_500 }, now: () => clock });
    expect(statements).toHaveLength(5);
    expect(metadata.semanticViews).toEqual([]);
    expect(metadata.notes).toEqual(['Collection stopped early: the time budget (5s) ran out.']);
  });

  it('fails when the tables cannot be read, since nothing can be drafted without them', async () => {
    const { run } = acmeWarehouse({ fail: /INFORMATION_SCHEMA\.TABLES/ });
    await expect(collectWarehouseMetadata(run)).rejects.toThrow('insufficient privileges');
  });

  it('carries on without semantic views or a profile it cannot read', async () => {
    const noViews = await collectWarehouseMetadata(acmeWarehouse({ fail: /^SHOW SEMANTIC VIEWS/ }).run);
    expect(noViews.semanticViews).toEqual([]);
    expect(noViews.notes).toEqual(['Semantic views could not be listed (Query execution failed: insufficient privileges).']);

    const noProfile = await collectWarehouseMetadata(acmeWarehouse({ fail: /"CURRENCY"\)/ }).run);
    expect(noProfile.profiles.map((p) => p.dimension)).toEqual(['ORDER_CHANNEL']);
    expect(noProfile.notes).toEqual([
      'Dimension CURRENCY of ANALYTICS.MARTS.SV_REVENUE could not be profiled (Query execution failed: insufficient privileges).',
    ]);
  });

  it('needs a current database', async () => {
    await expect(collectWarehouseMetadata(acmeWarehouse({ database: null }).run)).rejects.toThrow('no current database');
  });
});

describe('helpers', () => {
  it('quotes identifiers and literals so names cannot break out', () => {
    expect(quoteIdent('my"db')).toBe('"my""db"');
    expect(quoteLiteral("it's")).toBe("'it''s'");
    expect(quoteLiteral('a\\')).toBe("'a\\\\'");
    expect(validateReadOnlyQuery(`SHOW SCHEMAS IN DATABASE ${quoteIdent('x"; DROP TABLE t; --')}`)).toBe(true);
  });

  it('profiles text dimensions with category-like names only', () => {
    const dim = (name: string, dataType: string | null) => ({ name, dataType, table: null, comment: null, expression: null });
    expect(looksCategorical(dim('PLAN_TIER', 'VARCHAR(20)'))).toBe(true);
    expect(looksCategorical(dim('IS_PAID', 'BOOLEAN'))).toBe(true);
    expect(looksCategorical(dim('STATUS', null))).toBe(true);
    expect(looksCategorical(dim('CUSTOMER_ID', 'VARCHAR'))).toBe(false);
    expect(looksCategorical(dim('EMAIL', 'VARCHAR'))).toBe(false);
    expect(looksCategorical(dim('CREATED_AT', 'VARCHAR'))).toBe(false);
    expect(looksCategorical(dim('AMOUNT', 'NUMBER(38,2)'))).toBe(false);
  });

  it('folds DESCRIBE SEMANTIC VIEW rows; a logical table without its full base table has none', () => {
    const rows = [
      { object_kind: 'TABLE', object_name: 'T', parent_entity: null, property: 'BASE_TABLE_NAME', property_value: 'X' },
      { object_kind: 'DERIVED_METRIC', object_name: 'M', parent_entity: null, property: 'COMMENT', property_value: 'derived' },
      { object_kind: 'FACT', object_name: 'F', parent_entity: 'T', property: 'DATA_TYPE', property_value: 'NUMBER' },
    ];
    expect(mapSemanticViewDescription(rows)).toEqual({
      tables: [{ name: 'T', baseTable: null }],
      dimensions: [],
      metrics: [{ name: 'M', table: null, dataType: null, comment: 'derived', expression: null }],
    });
  });

  it('leaves out PRIVATE metrics, which cannot be queried', () => {
    const rows = [
      { object_kind: 'METRIC', object_name: 'HELPER', parent_entity: 'T', property: 'EXPRESSION', property_value: 'SUM(t.x)' },
      { object_kind: 'METRIC', object_name: 'HELPER', parent_entity: 'T', property: 'ACCESS_MODIFIER', property_value: 'PRIVATE' },
      { object_kind: 'METRIC', object_name: 'TOTAL', parent_entity: 'T', property: 'ACCESS_MODIFIER', property_value: 'PUBLIC' },
      { object_kind: 'DERIVED_METRIC', object_name: 'RATIO', parent_entity: null, property: 'ACCESS_MODIFIER', property_value: 'PUBLIC' },
    ];
    expect(mapSemanticViewDescription(rows).metrics.map((m) => m.name)).toEqual(['TOTAL', 'RATIO']);
  });
});
