import type { MetadataQuery } from '../collect';

// A small sample warehouse: Acme Bikes sells and rents bikes through a
// web shop and stores. dbt builds MARTS from a Shopify source; analysts have
// personal DBT_ schemas; one semantic view publishes revenue.

const schemaRows = ['DBT_AKIM', 'DBT_JSMITH', 'INFORMATION_SCHEMA', 'MARTS', 'PUBLIC', 'RAW_SHOPIFY', 'SANDBOX', 'SNAPSHOTS', 'STAGING'].map((name) => ({
  created_on: '2026-01-01',
  name,
  database_name: 'ANALYTICS',
  comment: name === 'MARTS' ? 'Reporting tables built by dbt' : '',
}));

const table = (schema: string, name: string, type: string, rows: number | null, comment: string | null) => ({
  TABLE_SCHEMA: schema,
  TABLE_NAME: name,
  TABLE_TYPE: type,
  ROW_COUNT: rows,
  COMMENT: comment,
});

const tableRows = [
  table('DBT_JSMITH', 'FCT_ORDERS', 'BASE TABLE', 10, null),
  table('MARTS', 'DIM_CUSTOMERS', 'BASE TABLE', 52_000, 'One row per customer. Use for: customer counts by region.'),
  table('MARTS', 'DIM_DATE', 'BASE TABLE', 3_650, 'Calendar'),
  table('MARTS', 'DIM_PRODUCTS', 'BASE TABLE', 840, 'Bikes and accessories'),
  table('MARTS', 'FCT_ORDERS', 'BASE TABLE', 1_200_000, 'One row per order line.'),
  table('MARTS', 'FCT_RENTALS', 'BASE TABLE', 300_000, 'One row per rental'),
  table('MARTS', 'SV_REVENUE', 'VIEW', null, 'Revenue semantic view'),
  table('RAW_SHOPIFY', 'ORDERS', 'BASE TABLE', 1_300_000, null),
  table('SNAPSHOTS', 'CUSTOMERS_SNAPSHOT', 'BASE TABLE', 90_000, null),
  table('STAGING', 'STG_SHOPIFY__ORDERS', 'VIEW', null, null),
];

const column = (schema: string, tableName: string, name: string, type: string, comment: string | null = null) => ({
  TABLE_SCHEMA: schema,
  TABLE_NAME: tableName,
  COLUMN_NAME: name,
  DATA_TYPE: type,
  COMMENT: comment,
});

const columnRows = [
  column('MARTS', 'DIM_CUSTOMERS', 'CUSTOMER_ID', 'TEXT'),
  column('MARTS', 'DIM_CUSTOMERS', 'REGION', 'TEXT', 'Sales region'),
  column('MARTS', 'FCT_ORDERS', 'ORDER_ID', 'TEXT'),
  column('MARTS', 'FCT_ORDERS', 'CUSTOMER_ID', 'TEXT'),
  column('MARTS', 'FCT_ORDERS', 'AMOUNT', 'NUMBER', 'Order amount in CURRENCY'),
  column('RAW_SHOPIFY', 'ORDERS', 'ID', 'NUMBER'),
];

const describe = (kind: string, name: string, parent: string | null, property: string, value: string) => ({
  object_kind: kind,
  object_name: name,
  parent_entity: parent,
  property,
  property_value: value,
});

const svRevenueRows = [
  describe('TABLE', 'ORDERS', null, 'BASE_TABLE_DATABASE_NAME', 'ANALYTICS'),
  describe('TABLE', 'ORDERS', null, 'BASE_TABLE_SCHEMA_NAME', 'MARTS'),
  describe('TABLE', 'ORDERS', null, 'BASE_TABLE_NAME', 'FCT_ORDERS'),
  describe('TABLE', 'CUSTOMERS', null, 'BASE_TABLE_DATABASE_NAME', 'ANALYTICS'),
  describe('TABLE', 'CUSTOMERS', null, 'BASE_TABLE_SCHEMA_NAME', 'MARTS'),
  describe('TABLE', 'CUSTOMERS', null, 'BASE_TABLE_NAME', 'DIM_CUSTOMERS'),
  describe('DIMENSION', 'ORDER_CHANNEL', 'ORDERS', 'EXPRESSION', 'orders.order_channel'),
  describe('DIMENSION', 'ORDER_CHANNEL', 'ORDERS', 'DATA_TYPE', 'VARCHAR(16777216)'),
  describe('DIMENSION', 'ORDER_CHANNEL', 'ORDERS', 'COMMENT', 'Sales channel'),
  describe('DIMENSION', 'CURRENCY', 'ORDERS', 'EXPRESSION', 'currency'),
  describe('DIMENSION', 'CURRENCY', 'ORDERS', 'DATA_TYPE', 'VARCHAR(3)'),
  describe('DIMENSION', 'CURRENCY', 'ORDERS', 'COMMENT', 'ISO currency of the order amount'),
  describe('DIMENSION', 'ORDER_DATE', 'ORDERS', 'DATA_TYPE', 'DATE'),
  describe('DIMENSION', 'CUSTOMER_ID', 'CUSTOMERS', 'DATA_TYPE', 'VARCHAR(16777216)'),
  describe('DIMENSION', 'REGION', 'CUSTOMERS', 'DATA_TYPE', 'VARCHAR(16777216)'),
  describe('DIMENSION', 'REGION', 'CUSTOMERS', 'COMMENT', 'Sales region'),
  describe('METRIC', 'GROSS_REVENUE', 'ORDERS', 'EXPRESSION', 'SUM(orders.amount)'),
  describe('METRIC', 'GROSS_REVENUE', 'ORDERS', 'COMMENT', 'Order amount before refunds'),
  describe('METRIC', 'NEW_CUSTOMERS', 'CUSTOMERS', 'EXPRESSION', 'COUNT(customers.customer_id)'),
  describe('METRIC', 'ACTIVE_CUSTOMERS', 'CUSTOMERS', 'EXPRESSION', 'COUNT(DISTINCT customers.customer_id)'),
  describe('RELATIONSHIP', 'ORDERS_TO_CUSTOMERS', null, 'TABLE', 'ORDERS'),
];

/** Distinct values per profiled dimension. REGION has more than the default limit of 20. */
export const PROFILE_VALUES: Record<string, string[]> = {
  ORDER_CHANNEL: ['web', 'store'],
  CURRENCY: ['USD', 'EUR'],
  REGION: Array.from({ length: 25 }, (_, i) => `R${i}`),
};

/**
 * A MetadataQuery answering Acme's metadata statements, recording each one.
 * `fail` makes statements matching it throw.
 */
export function acmeWarehouse(options: { fail?: RegExp; database?: string | null } = {}) {
  const statements: string[] = [];
  const run: MetadataQuery = async (sql) => {
    statements.push(sql);
    if (options.fail?.test(sql)) throw new Error('Query execution failed: insufficient privileges');
    if (sql.startsWith('SELECT CURRENT_DATABASE()')) {
      return [{ DATABASE_NAME: options.database === undefined ? 'ANALYTICS' : options.database, SCHEMA_NAME: 'MARTS' }];
    }
    if (sql.startsWith('SHOW SCHEMAS')) return schemaRows;
    if (sql.includes('INFORMATION_SCHEMA.TABLES')) {
      const limit = Number(/LIMIT (\d+)/.exec(sql)![1]);
      return tableRows.slice(0, limit);
    }
    if (sql.includes('INFORMATION_SCHEMA.COLUMNS')) {
      const schemas = [...sql.matchAll(/'([^']+)'/g)].map((m) => m[1]);
      const limit = Number(/LIMIT (\d+)/.exec(sql)![1]);
      return columnRows.filter((c) => schemas.includes(c.TABLE_SCHEMA)).slice(0, limit);
    }
    if (sql.startsWith('SHOW SEMANTIC VIEWS')) {
      return [{ name: 'SV_REVENUE', schema_name: 'MARTS', database_name: 'ANALYTICS', comment: 'Order revenue by channel, currency and customer region' }];
    }
    if (sql.startsWith('DESCRIBE SEMANTIC VIEW')) return svRevenueRows;
    const dimension = /DIMENSIONS "[^"]+"\."([^"]+)"\) LIMIT (\d+)/.exec(sql);
    if (dimension) {
      return (PROFILE_VALUES[dimension[1]] ?? []).slice(0, Number(dimension[2])).map((v) => ({ [dimension[1]]: v }));
    }
    throw new Error(`Unexpected statement: ${sql}`);
  };
  return { run, statements };
}

/** A small dbt manifest for Acme's project (schema v12 shape, trimmed). */
export const ACME_MANIFEST = {
  metadata: { dbt_schema_version: 'https://schemas.getdbt.com/dbt/manifest/v12.json' },
  nodes: {
    'model.acme.fct_orders': {
      resource_type: 'model',
      name: 'fct_orders',
      alias: 'fct_orders',
      database: 'analytics',
      schema: 'marts',
      fqn: ['acme', 'marts', 'fct_orders'],
      description: 'Order lines',
      config: { materialized: 'table' },
      depends_on: { nodes: ['model.acme.int_orders_enriched', 'model.acme.stg_shopify__orders'] },
    },
    'model.acme.dim_customers': {
      resource_type: 'model',
      name: 'dim_customers',
      alias: 'dim_customers',
      database: 'analytics',
      schema: 'marts',
      fqn: ['acme', 'marts', 'dim_customers'],
      config: { materialized: 'table' },
      depends_on: { nodes: ['source.acme.shopify.customers'] },
    },
    'model.acme.stg_shopify__orders': {
      resource_type: 'model',
      name: 'stg_shopify__orders',
      database: 'analytics',
      schema: 'staging',
      fqn: ['acme', 'staging', 'stg_shopify__orders'],
      config: { materialized: 'view' },
      depends_on: { nodes: ['source.acme.shopify.orders'] },
    },
    'model.acme.int_orders_enriched': {
      resource_type: 'model',
      name: 'int_orders_enriched',
      database: 'analytics',
      schema: 'intermediate',
      fqn: ['acme', 'intermediate', 'int_orders_enriched'],
      config: { materialized: 'ephemeral' },
      depends_on: { nodes: ['model.acme.stg_shopify__orders'] },
    },
    'test.acme.relationships_fct_orders_customer_id.abc': {
      resource_type: 'test',
      attached_node: 'model.acme.fct_orders',
      column_name: 'customer_id',
      test_metadata: { name: 'relationships', kwargs: { column_name: 'customer_id', to: "ref('dim_customers')", field: 'customer_id' } },
    },
    'test.acme.accepted_values_fct_orders_order_channel.def': {
      resource_type: 'test',
      attached_node: 'model.acme.fct_orders',
      column_name: 'order_channel',
      test_metadata: { name: 'accepted_values', kwargs: { column_name: 'order_channel', values: ['web', 'store', 'marketplace'] } },
    },
    'test.acme.not_null_fct_orders_order_id.ghi': {
      resource_type: 'test',
      attached_node: 'model.acme.fct_orders',
      column_name: 'order_id',
      test_metadata: { name: 'not_null', kwargs: { column_name: 'order_id' } },
    },
    'seed.acme.country_codes': { resource_type: 'seed', name: 'country_codes' },
  },
  sources: {
    'source.acme.shopify.orders': { source_name: 'shopify', name: 'orders', source_description: 'Shopify store', description: '' },
    'source.acme.shopify.customers': { source_name: 'shopify', name: 'customers', source_description: 'Shopify store' },
  },
  metrics: {
    'metric.acme.gross_revenue': { name: 'gross_revenue', label: 'Gross revenue', description: 'Order amount', type: 'simple' },
    'metric.acme.rental_hours': { name: 'rental_hours', label: 'Rental hours', description: '', type: 'simple' },
  },
};
