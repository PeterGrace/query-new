import { describe, expect, it } from 'vitest';
import { queryDeadline } from '@/lib/warehouse/deadlines';
import type { TableDescription, TableInfo, WarehouseClient } from '@/lib/warehouse/types';
import { describeTableForModel, describeTableSchema, executeDescribeTableOn, executeListTablesOn, listTablesForModel, listTablesSchema } from './snowflake';

describe('describeTableForModel', () => {
  it('drops empty per-column fields and the default VARCHAR length, keeping what the prompts read', () => {
    const out = describeTableForModel({
      table: 'MARTS.DIM_USERS',
      object_type: 'TABLE',
      description: 'One row per user.',
      row_count: undefined,
      columns: [
        { column_name: 'USER_ID', data_type: 'VARCHAR(16777216)', is_nullable: false, column_default: null, comment: 'Primary key' },
        { column_name: 'COUNTRY', data_type: 'VARCHAR(2)', is_nullable: true, column_default: null, comment: null },
        { column_name: 'CREATED_AT', data_type: 'TIMESTAMP_NTZ(9)', is_nullable: true, column_default: 'CURRENT_TIMESTAMP()', comment: null },
      ],
    });
    expect(out.columns).toEqual([
      { column_name: 'USER_ID', data_type: 'VARCHAR', is_nullable: false, comment: 'Primary key' },
      { column_name: 'COUNTRY', data_type: 'VARCHAR(2)' },
      { column_name: 'CREATED_AT', data_type: 'TIMESTAMP_NTZ(9)', column_default: 'CURRENT_TIMESTAMP()' },
    ]);
    expect(out).toMatchObject({ table: 'MARTS.DIM_USERS', object_type: 'TABLE', description: 'One row per user.' });
  });

  it('keeps semantic_role, logical_table and usage for a semantic view', () => {
    const out = describeTableForModel({
      table: 'CUBE_ACCOUNTS_DAILY',
      object_type: 'SEMANTIC_VIEW',
      description: null,
      row_count: undefined,
      usage: 'Query it as SELECT * FROM SEMANTIC_VIEW(...)',
      columns: [
        {
          column_name: 'METRIC_ARR',
          data_type: 'NUMBER(38,2)',
          is_nullable: true,
          column_default: null,
          comment: 'ARR in USD',
          semantic_role: 'metric',
          logical_table: 'CUSTOMERS',
        },
      ],
    });
    expect(out.usage).toContain('SEMANTIC_VIEW');
    expect(out.columns[0]).toEqual({
      column_name: 'METRIC_ARR',
      data_type: 'NUMBER(38,2)',
      comment: 'ARR in USD',
      semantic_role: 'metric',
      logical_table: 'CUSTOMERS',
    });
  });
});

describe('listTablesForModel', () => {
  const table = (name: string, catalog = 'REPORTING') => ({
    table_name: name,
    table_schema: 'MARTS',
    table_catalog: catalog,
    object_type: 'TABLE',
    row_count: 10,
    description: 'A table.',
  });

  it('names the database once when every table shares it', () => {
    expect(listTablesForModel({ tables: [table('A'), table('B')], count: 2 })).toEqual({
      database: 'REPORTING',
      tables: [
        { table_name: 'A', table_schema: 'MARTS', object_type: 'TABLE', row_count: 10, description: 'A table.' },
        { table_name: 'B', table_schema: 'MARTS', object_type: 'TABLE', row_count: 10, description: 'A table.' },
      ],
      count: 2,
    });
  });

  it('leaves a multi-database listing as it is', () => {
    const result = { tables: [table('A'), table('B', 'INTERMEDIATE')], count: 2 };
    expect(listTablesForModel(result)).toBe(result);
  });
});

// list_tables and describe_table on another engine (executeListTablesOn, executeDescribeTableOn), byte for byte:
// the neutral TableInfo and TableDescription a WarehouseClient returns, in the rows the agent and run_events get.
describe('list_tables and describe_table on a WarehouseClient', () => {
  const DEADLINE = queryDeadline('metadata');
  const LISTED: TableInfo[] = [
    { catalog: 'app', schema: 'public', name: 'orders', kind: 'TABLE', rowEstimate: 42, description: 'One row per order' },
    { catalog: 'app', schema: 'public', name: 'users_v', kind: 'VIEW', rowEstimate: 7, description: '' },
    { catalog: 'app', schema: 'public', name: 'events', kind: 'TABLE', rowEstimate: null },
  ];
  const DESCRIBED: TableDescription = {
    table: { schema: 'public', name: 'orders' },
    description: 'One row per order',
    columns: [
      { name: 'id', type: 'bigint', nullable: false, defaultValue: "nextval('orders_id_seq')", comment: 'The order' },
      { name: 'note', type: 'text', nullable: true },
    ],
  };
  const client = (tables: TableInfo[]) =>
    ({ listTables: async () => tables, describeTable: async () => DESCRIBED }) as unknown as WarehouseClient;

  it('lists tables with the catalog when known, a row count only on a table that has one, and no empty description', async () => {
    const listing = await executeListTablesOn(client(LISTED), listTablesSchema.parse({ schema: 'public' }), DEADLINE);
    const rows = [
      { table_name: 'orders', table_schema: 'public', table_catalog: 'app', object_type: 'TABLE', row_count: 42, description: 'One row per order' },
      { table_name: 'users_v', table_schema: 'public', table_catalog: 'app', object_type: 'VIEW' },
      { table_name: 'events', table_schema: 'public', table_catalog: 'app', object_type: 'TABLE' },
    ];
    expect(JSON.stringify(listing)).toBe(JSON.stringify({ tables: rows, count: 3 }));
    expect(JSON.stringify(listTablesForModel(listing))).toBe(
      JSON.stringify({ database: 'app', tables: rows.map(({ table_catalog: _catalog, ...rest }) => rest), count: 3 }),
    );

    const noCatalog = await executeListTablesOn(client([{ schema: 'main', name: 't', kind: 'OTHER' }]), listTablesSchema.parse({}), DEADLINE);
    expect(JSON.stringify(noCatalog)).toBe(JSON.stringify({ tables: [{ table_name: 't', table_schema: 'main', object_type: 'OTHER' }], count: 1 }));
    // One (unknown) catalog: `database` is undefined, so the JSON the model reads is the listing's.
    expect(JSON.stringify(listTablesForModel(noCatalog))).toBe(JSON.stringify(noCatalog));
  });

  it('describes a table with TABLE for an unknown kind and null for a missing default or comment, and the model view drops the empty ones', async () => {
    const described = await executeDescribeTableOn(client([]), describeTableSchema.parse({ table: 'public.orders', include_stats: true }), DEADLINE);
    expect(JSON.stringify(described)).toBe(
      JSON.stringify({
        table: 'public.orders',
        object_type: 'TABLE',
        description: 'One row per order',
        columns: [
          { column_name: 'id', data_type: 'bigint', is_nullable: false, column_default: "nextval('orders_id_seq')", comment: 'The order' },
          { column_name: 'note', data_type: 'text', is_nullable: true, column_default: null, comment: null },
        ],
      }),
    );
    expect(JSON.stringify(describeTableForModel(described))).toBe(
      JSON.stringify({
        table: 'public.orders',
        object_type: 'TABLE',
        description: 'One row per order',
        columns: [
          { column_name: 'id', data_type: 'bigint', is_nullable: false, column_default: "nextval('orders_id_seq')", comment: 'The order' },
          { column_name: 'note', data_type: 'text' },
        ],
      }),
    );
  });
});
