import { gzipSync } from 'node:zlib';
import { describe, expect, it } from 'vitest';
import { ACME_MANIFEST } from './__fixtures__/acme';
import { zipOf } from './__fixtures__/zip';
import { findModel, ManifestTooLargeError, manifestFromZip, manifestText, parseDbtManifest, type DbtModel } from './dbt-manifest';

describe('parseDbtManifest', () => {
  it('reads models, layers, dependencies, relationships, accepted values, tests, sources and metrics', () => {
    const manifest = parseDbtManifest(JSON.stringify(ACME_MANIFEST));
    expect(manifest.models.find((m) => m.name === 'fct_orders')).toEqual({
      id: 'model.acme.fct_orders',
      name: 'fct_orders',
      relation: 'fct_orders',
      database: 'analytics',
      schema: 'marts',
      materialized: 'table',
      description: 'Order lines',
      folders: ['marts'],
      path: null,
      dependsOn: ['int_orders_enriched', 'stg_shopify__orders'],
      parents: ['model.acme.int_orders_enriched', 'model.acme.stg_shopify__orders'],
      columns: [],
    });
    expect(manifest.models.find((m) => m.name === 'dim_customers')?.dependsOn).toEqual(['shopify.customers']);
    expect(manifest.models.map((m) => m.name)).not.toContain('country_codes');
    expect(manifest.relationships).toEqual([
      { model: 'fct_orders', modelId: 'model.acme.fct_orders', column: 'customer_id', toModel: 'dim_customers', toColumn: 'customer_id' },
    ]);
    expect(manifest.acceptedValues).toEqual([{ model: 'fct_orders', modelId: 'model.acme.fct_orders', column: 'order_channel', values: ['web', 'store', 'marketplace'] }]);
    expect(manifest.tests).toEqual([
      { modelId: 'model.acme.fct_orders', column: 'customer_id', name: 'relationships' },
      { modelId: 'model.acme.fct_orders', column: 'order_channel', name: 'accepted_values' },
      { modelId: 'model.acme.fct_orders', column: 'order_id', name: 'not_null' },
    ]);
    expect(manifest.sources).toEqual([
      { id: 'source.acme.shopify.orders', sourceName: 'shopify', name: 'orders', description: 'Shopify store' },
      { id: 'source.acme.shopify.customers', sourceName: 'shopify', name: 'customers', description: 'Shopify store' },
    ]);
    expect(manifest.metrics).toEqual([
      { name: 'gross_revenue', label: 'Gross revenue', description: 'Order amount', type: 'simple' },
      { name: 'rental_hours', label: 'Rental hours', description: null, type: 'simple' },
    ]);
  });

  it('uses the alias as the relation and reads a package-qualified ref', () => {
    const manifest = parseDbtManifest(
      JSON.stringify({
        nodes: {
          'model.p.orders_v2': { resource_type: 'model', name: 'orders_v2', alias: 'orders', fqn: ['p', 'orders_v2'], config: {} },
          'model.p.users': { resource_type: 'model', name: 'users', fqn: ['p', 'users'] },
          't.1': {
            resource_type: 'test',
            attached_node: 'model.p.orders_v2',
            test_metadata: { name: 'relationships', kwargs: { column_name: 'user_id', to: 'ref("p", "users")', field: 'id' } },
          },
        },
      }),
    );
    expect(manifest.models[0]).toMatchObject({ relation: 'orders', folders: [], materialized: null });
    expect(manifest.relationships).toEqual([{ model: 'orders_v2', modelId: 'model.p.orders_v2', column: 'user_id', toModel: 'users', toColumn: 'id' }]);
  });

  it('leaves out the file path of a model from a package, which is not in the project', () => {
    const manifest = parseDbtManifest(
      JSON.stringify({
        metadata: { project_name: 'app' },
        nodes: {
          'model.app.orders': { resource_type: 'model', name: 'orders', package_name: 'app', fqn: ['app', 'orders'], original_file_path: 'models/orders.sql' },
          'model.pkg.events': { resource_type: 'model', name: 'events', package_name: 'pkg', fqn: ['pkg', 'events'], original_file_path: 'models/events.sql' },
        },
      }),
    );
    expect(manifest.models.map((m) => [m.name, m.path])).toEqual([
      ['orders', 'models/orders.sql'],
      ['events', null],
    ]);
  });

  it('skips malformed entries instead of failing', () => {
    const manifest = parseDbtManifest(
      JSON.stringify({
        nodes: {
          a: null,
          b: { resource_type: 'model' },
          c: { resource_type: 'test', attached_node: 'model.x.unknown', test_metadata: { name: 'accepted_values', kwargs: { column_name: 'c', values: ['x'] } } },
          d: { resource_type: 'test', test_metadata: 'nope' },
        },
        sources: { s: { name: 'no_source_name' } },
        metrics: { m: { label: 'no name' } },
      }),
    );
    expect(manifest).toEqual({ generatedAt: null, models: [], sources: [], relationships: [], acceptedValues: [], tests: [], metrics: [] });
  });

  it('reads the file path, when dbt wrote the manifest, and a package test with its namespace', () => {
    const manifest = parseDbtManifest(
      JSON.stringify({
        metadata: { generated_at: '2026-11-06T22:10:00.123Z' },
        nodes: {
          'model.p.orders': { resource_type: 'model', name: 'orders', fqn: ['p', 'orders'], original_file_path: 'models/orders.sql' },
          't.1': {
            resource_type: 'test',
            attached_node: 'model.p.orders',
            test_metadata: { name: 'expression_is_true', namespace: 'dbt_utils', kwargs: { expression: 'amount >= 0' } },
          },
        },
      }),
    );
    expect(manifest.generatedAt).toBe('2026-11-06T22:10:00.123Z');
    expect(manifest.models[0].path).toBe('models/orders.sql');
    expect(manifest.tests).toEqual([{ modelId: 'model.p.orders', column: null, name: 'dbt_utils.expression_is_true' }]);
  });

  it('rejects something that is not a manifest', () => {
    expect(() => parseDbtManifest('{"version": 2}')).toThrow('Not a dbt manifest');
    expect(() => parseDbtManifest('not json')).toThrow();
  });
});

/** One model with documented columns and one metric, under each schema version's top-level keys. */
function versioned(version: 10 | 11 | 12) {
  const extra = { 10: { semantic_models: {} }, 11: { semantic_models: {}, saved_queries: {} }, 12: { semantic_models: {}, saved_queries: {}, unit_tests: {} } }[version];
  return {
    metadata: { dbt_schema_version: `https://schemas.getdbt.com/dbt/manifest/v${version}.json`, dbt_version: '1.8.0' },
    nodes: {
      'model.acme.fct_rentals': {
        resource_type: 'model',
        name: 'fct_rentals',
        fqn: ['acme', 'marts', 'fct_rentals'],
        description: 'One row per rental',
        columns: {
          store: { name: 'store', description: 'Store the bike was rented from', data_type: 'text', meta: {}, tags: [] },
          minutes: { name: 'minutes', description: '', data_type: 'number' },
        },
        config: { materialized: 'table' },
      },
    },
    sources: {},
    metrics: { 'metric.acme.rentals': { name: 'rentals', label: 'Rentals', description: 'Rentals started', type: 'simple' } },
    ...extra,
  };
}

describe('parseDbtManifest across schema versions', () => {
  it.each([10, 11, 12] as const)('reads documented columns and metrics from a v%i manifest', (version) => {
    const manifest = parseDbtManifest(JSON.stringify(versioned(version)));
    expect(manifest.models).toEqual([
      expect.objectContaining({
        name: 'fct_rentals',
        description: 'One row per rental',
        columns: [
          { name: 'store', description: 'Store the bike was rented from' },
          { name: 'minutes', description: null },
        ],
      }),
    ]);
    expect(manifest.metrics).toEqual([{ name: 'rentals', label: 'Rentals', description: 'Rentals started', type: 'simple' }]);
  });
});

describe('manifestText', () => {
  const json = JSON.stringify(ACME_MANIFEST);

  it('reads a plain manifest as written', async () => {
    expect(await manifestText(new Blob([json]))).toBe(json);
  });

  it('unzips a gzipped one, whatever its name', async () => {
    expect(await manifestText(new Blob([gzipSync(json)]))).toBe(json);
  });

  it('stops unzipping past the cap rather than expanding it into memory', async () => {
    await expect(manifestText(new Blob([gzipSync(' '.repeat(10_000))]), 1_000)).rejects.toBeInstanceOf(ManifestTooLargeError);
    await expect(manifestText(new Blob([new Uint8Array(1_001)]), 1_000)).rejects.toBeInstanceOf(ManifestTooLargeError);
  });

  it('refuses a corrupt gzip', async () => {
    const bytes = gzipSync(json).subarray(0, 40);
    await expect(manifestText(new Blob([bytes]))).rejects.toThrow('not a valid .gz file');
  });
});

describe('findModel', () => {
  const model = (name: string, schema: string, relation = name): DbtModel => ({ id: `model.p.${name}`, name, relation, database: 'analytics', schema, materialized: 'table', description: null, folders: [], path: null, dependsOn: [], parents: [], columns: [] });
  const models = [model('stg_orders', 'staging', 'fct_orders'), model('fct_orders', 'marts'), model('dim_users', 'marts', 'users')];

  it("picks the model in a qualified name's schema", () => {
    expect(findModel(models, 'ANALYTICS.MARTS.FCT_ORDERS')).toBe(models[1]);
    expect(findModel(models, 'staging.fct_orders')).toBe(models[0]);
  });

  it('picks none for a bare name several models have as their relation', () => {
    expect(findModel(models, 'fct_orders')).toBeUndefined();
  });

  it("falls back to the model's own name for a bare name no relation has", () => {
    expect(findModel(models, 'DIM_USERS')).toBe(models[2]);
    expect(findModel(models, 'marts.dim_users')).toBeUndefined();
  });
});

describe('manifestFromZip', () => {
  const json = JSON.stringify(ACME_MANIFEST);

  it('reads a deflated manifest.json', async () => {
    expect(await manifestFromZip(zipOf([{ name: 'manifest.json', data: json }]))).toBe(json);
  });

  it('reads a stored manifest.json', async () => {
    expect(await manifestFromZip(zipOf([{ name: 'manifest.json', data: json, method: 0 }]))).toBe(json);
  });

  it('finds manifest.json among other files and in a folder, with sizes in a data descriptor', async () => {
    const zip = zipOf([
      { name: 'run_results.json', data: '{}' },
      { name: 'target/manifest.json', data: json, descriptor: true },
    ]);
    expect(await manifestFromZip(zip)).toBe(json);
  });

  it('refuses a zip without manifest.json', async () => {
    await expect(manifestFromZip(zipOf([{ name: 'catalog.json', data: '{}' }]))).rejects.toThrow('the zip has no manifest.json');
  });

  it('refuses something that is not a zip', async () => {
    await expect(manifestFromZip(Buffer.from(json))).rejects.toThrow('not a valid zip archive');
  });

  it('refuses an entry over the cap before unzipping it', async () => {
    await expect(manifestFromZip(zipOf([{ name: 'manifest.json', data: json }]), 100)).rejects.toThrow(ManifestTooLargeError);
  });

  it('stops unzipping at the cap when the entry understates its size', async () => {
    const zip = zipOf([{ name: 'manifest.json', data: json, claimedSize: 10 }]);
    await expect(manifestFromZip(zip, 100)).rejects.toThrow(ManifestTooLargeError);
  });

  it('refuses a stored entry over the cap when the entry understates its size', async () => {
    const zip = zipOf([{ name: 'manifest.json', data: json, method: 0, claimedSize: 10 }]);
    await expect(manifestFromZip(zip, 100)).rejects.toThrow(ManifestTooLargeError);
  });

  it('reads the shallowest manifest.json when a package bundles another one deeper down', async () => {
    const zip = zipOf([
      { name: 'dbt_packages/dbt_utils/target/manifest.json', data: '{"nodes":{}}' },
      { name: 'target/manifest.json', data: json },
    ]);
    expect(await manifestFromZip(zip)).toBe(json);
  });
});
