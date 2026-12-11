import { describe, expect, it } from 'vitest';
import { ACME_MANIFEST } from '@/lib/onboarding/__fixtures__/acme';
import { parseDbtManifest, type DbtManifest } from '@/lib/onboarding/dbt-manifest';
import { executeGetModelLineage, getModelLineageSchema, modelLineage } from './dbt-lineage';

const acme = parseDbtManifest(JSON.stringify(ACME_MANIFEST));

/** A manifest of models named by `edges` (child → parents), all in analytics.marts. */
function chain(edges: Record<string, string[]>): DbtManifest {
  const nodes = Object.fromEntries(
    Object.entries(edges).map(([name, parents]) => [
      `model.p.${name}`,
      { resource_type: 'model', name, database: 'analytics', schema: 'marts', fqn: ['p', name], depends_on: { nodes: parents.map((p) => `model.p.${p}`) } },
    ]),
  );
  return parseDbtManifest(JSON.stringify({ nodes }));
}

describe('modelLineage', () => {
  it('gives a model its direct parents and children, relation, materialization and description', () => {
    const lineage = modelLineage(acme, 'int_orders_enriched');
    expect(lineage).toMatchObject({
      found: true,
      type: 'model',
      model: 'int_orders_enriched',
      relation: 'analytics.intermediate.int_orders_enriched',
      materialized: 'ephemeral',
      folders: ['intermediate'],
      upstream: [{ name: 'stg_shopify__orders', type: 'model', depth: 1, relation: 'analytics.staging.stg_shopify__orders', materialized: 'view' }],
      downstream: [{ name: 'fct_orders', type: 'model', depth: 1, relation: 'analytics.marts.fct_orders', materialized: 'table' }],
    });
  });

  it('follows parents to sources further up with a larger depth', () => {
    const lineage = modelLineage(acme, 'fct_orders', 2);
    expect(lineage.found && lineage.type === 'model' && lineage.upstream).toEqual([
      expect.objectContaining({ name: 'int_orders_enriched', depth: 1 }),
      expect.objectContaining({ name: 'stg_shopify__orders', depth: 1 }),
      { name: 'shopify.orders', type: 'source', depth: 2 },
    ]);
  });

  it('labels column tests with their relationship target and accepted values', () => {
    const lineage = modelLineage(acme, 'fct_orders');
    expect(lineage.found && lineage.type === 'model' && lineage.columns).toEqual([
      { name: 'customer_id', description: null, tests: ['relationships → dim_customers.customer_id'] },
      { name: 'order_channel', description: null, tests: ['accepted_values: web, store, marketplace'] },
      { name: 'order_id', description: null, tests: ['not_null'] },
    ]);
  });

  describe('on a model with documented columns and a model-level test', () => {
    const users = parseDbtManifest(
      JSON.stringify({
        nodes: {
          'model.p.users': {
            resource_type: 'model',
            name: 'users',
            fqn: ['p', 'users'],
            columns: { id: { name: 'id', description: 'User id' }, email: { name: 'email', description: '' } },
          },
          't.1': { resource_type: 'test', attached_node: 'model.p.users', column_name: 'ID', test_metadata: { name: 'unique' } },
          't.2': { resource_type: 'test', attached_node: 'model.p.users', test_metadata: { name: 'recency', namespace: 'dbt_utils' } },
        },
      }),
    );

    it('lists the documented columns in order, with their descriptions and column tests', () => {
      const lineage = modelLineage(users, 'users');
      expect(lineage.found && lineage.type === 'model' && lineage.columns).toEqual([
        { name: 'id', description: 'User id', tests: ['unique'] },
        { name: 'email', description: null, tests: [] },
      ]);
    });

    it('lists a model-level test apart from the columns, with its package', () => {
      const lineage = modelLineage(users, 'users');
      expect(lineage.found && lineage.type === 'model' && lineage.tests).toEqual(['dbt_utils.recency']);
    });
  });

  it('finds a model by its qualified warehouse table, ignoring case', () => {
    expect(modelLineage(acme, 'ANALYTICS.MARTS.DIM_CUSTOMERS')).toMatchObject({ found: true, model: 'dim_customers' });
  });

  it('looks up a source and the models built from it', () => {
    expect(modelLineage(acme, 'shopify.orders', 2)).toEqual({
      found: true,
      type: 'source',
      source: 'shopify.orders',
      description: 'Shopify store',
      downstream: [
        expect.objectContaining({ name: 'stg_shopify__orders', depth: 1 }),
        expect.objectContaining({ name: 'fct_orders', depth: 2 }),
        expect.objectContaining({ name: 'int_orders_enriched', depth: 2 }),
      ],
    });
  });

  it('lists candidates when no single model matches', () => {
    expect(modelLineage(acme, 'orders')).toEqual({
      found: false,
      model: 'orders',
      candidates: ['fct_orders', 'stg_shopify__orders', 'int_orders_enriched'],
      note: expect.stringContaining('Call again with one of their names'),
    });
  });

  it('says so when nothing matches at all', () => {
    expect(modelLineage(acme, 'web_sessions')).toMatchObject({ found: false, candidates: [], note: expect.stringContaining('No model or source') });
  });

  it('lists each node once, at its nearest depth, through a diamond', () => {
    const manifest = chain({ a: [], b: ['a'], c: ['a'], d: ['b', 'c'] });
    const lineage = modelLineage(manifest, 'a', 5);
    expect(lineage.found && lineage.type === 'model' && lineage.downstream.map((n) => [n.name, n.depth])).toEqual([
      ['b', 1],
      ['c', 1],
      ['d', 2],
    ]);
  });

  it('cuts a hub model at 100 children and says so', () => {
    const edges: Record<string, string[]> = { hub: [] };
    for (let i = 0; i < 120; i++) edges[`child_${i}`] = ['hub'];
    const lineage = modelLineage(chain(edges), 'hub');
    expect(lineage.found && lineage.type === 'model' && [lineage.downstream.length, lineage.truncated]).toEqual([
      100,
      'downstream cut at 100 nodes; pass a smaller depth',
    ]);
  });
});

describe('modelLineage on versioned and same-named models', () => {
  const model = (name: string, schema: string, parents: string[], extra: Record<string, unknown> = {}) => ({
    resource_type: 'model',
    name,
    database: 'analytics',
    schema,
    fqn: ['app', name],
    depends_on: { nodes: parents },
    ...extra,
  });
  // dim_customers in two versions; "orders" in the root project and in a package.
  const manifest = parseDbtManifest(
    JSON.stringify({
      metadata: { project_name: 'app' },
      nodes: {
        'model.app.dim_customers.v1': model('dim_customers', 'marts', [], { version: 1, alias: 'dim_customers_v1' }),
        'model.app.dim_customers.v2': model('dim_customers', 'marts', [], { version: 2, alias: 'dim_customers_v2' }),
        'model.app.orders': model('orders', 'app', ['source.app.shop.orders']),
        'model.pkg.orders': model('orders', 'pkg', ['source.pkg.vendor.orders'], { package_name: 'pkg' }),
        'model.app.fct_orders': model('fct_orders', 'marts', ['model.app.dim_customers.v2', 'model.app.orders']),
        'test.pkg.unique_orders_id': { resource_type: 'test', attached_node: 'model.pkg.orders', column_name: 'id', test_metadata: { name: 'unique' } },
      },
      sources: {
        'source.app.shop.orders': { source_name: 'shop', name: 'orders' },
        'source.pkg.vendor.orders': { source_name: 'vendor', name: 'orders' },
      },
    }),
  );

  it('names a versioned parent by its model name and the relation of that version', () => {
    const lineage = modelLineage(manifest, 'fct_orders');
    expect(lineage.found && lineage.type === 'model' && lineage.upstream.map((n) => [n.name, n.relation])).toEqual([
      ['dim_customers', 'analytics.marts.dim_customers_v2'],
      ['orders', 'analytics.app.orders'],
    ]);
  });

  it('keeps the parents and children of same-named models in different packages apart', () => {
    const lineage = (table: string) => {
      const l = modelLineage(manifest, table);
      return l.found && l.type === 'model' && [l.upstream.map((n) => n.name), l.downstream.map((n) => n.name)];
    };
    expect([lineage('analytics.app.orders'), lineage('analytics.pkg.orders')]).toEqual([
      [['shop.orders'], ['fct_orders']],
      [['vendor.orders'], []],
    ]);
  });

  it('gives a model only its own tests when another model shares its name', () => {
    const tests = (table: string) => {
      const l = modelLineage(manifest, table);
      return l.found && l.type === 'model' && l.columns;
    };
    expect([tests('analytics.app.orders'), tests('analytics.pkg.orders')]).toEqual([[], [{ name: 'id', description: null, tests: ['unique'] }]]);
  });

  it('lists candidates for a bare name that two models share', () => {
    expect(modelLineage(manifest, 'dim_customers')).toMatchObject({
      found: false,
      candidates: ['dim_customers (analytics.marts.dim_customers_v1)', 'dim_customers (analytics.marts.dim_customers_v2)'],
    });
  });

  it('lists same-named models in different packages by their qualified relation', () => {
    expect(modelLineage(manifest, 'orders')).toMatchObject({
      found: false,
      candidates: ['orders (analytics.app.orders)', 'orders (analytics.pkg.orders)', 'fct_orders'],
      note: expect.stringContaining('the qualified relation'),
    });
  });

  it('finds each same-named candidate when called again with its qualified relation', () => {
    const relation = (table: string) => {
      const l = modelLineage(manifest, table);
      return l.found && l.type === 'model' && l.relation;
    };
    expect([relation('analytics.app.orders'), relation('analytics.pkg.orders')]).toEqual(['analytics.app.orders', 'analytics.pkg.orders']);
  });
});

describe('get_model_lineage', () => {
  it.each([1, 5])('takes a depth of %i', (depth) => {
    expect(getModelLineageSchema.safeParse({ model: 'fct_orders', depth }).success).toBe(true);
  });

  it.each([0, 6])('refuses a depth of %i', (depth) => {
    expect(getModelLineageSchema.safeParse({ model: 'fct_orders', depth }).success).toBe(false);
  });

  it('refuses a blank model name', () => {
    expect(getModelLineageSchema.safeParse({ model: '  ' }).success).toBe(false);
  });

  it('says which manifest answered and when dbt wrote it', async () => {
    const manifest = { ...acme, generatedAt: '2026-11-06T22:10:00Z' };
    const result = await executeGetModelLineage({ model: 'dim_customers' }, async () => ({ manifest, source: 'acme/dbt:target/manifest.json' }));
    expect(result).toMatchObject({
      found: true,
      model: 'dim_customers',
      upstream: [{ name: 'shopify.customers', type: 'source', depth: 1 }],
      manifest: { source: 'acme/dbt:target/manifest.json', generated_at: '2026-11-06T22:10:00Z' },
    });
  });
});
