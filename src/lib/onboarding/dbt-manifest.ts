import { gunzip, inflateRaw } from 'node:zlib';
import { promisify } from 'node:util';

// The parts of a dbt manifest.json (`dbt compile` / `dbt build` output,
// schema v10-v12) the onboarding drafter and the lineage tools use. Unknown or malformed entries are
// skipped, never fatal: the manifest is an optional, best-effort source.

/** A manifest past this size (read from the repo, or unzipped from an upload) is not parsed. */
export const MANIFEST_MAX_BYTES = 64_000_000;
/** The largest manifest upload, gzipped or not. */
export const MANIFEST_UPLOAD_MAX_BYTES = 50 * 1024 * 1024;

export class ManifestTooLargeError extends Error {
  constructor() {
    super(`The dbt manifest is over ${MANIFEST_MAX_BYTES / 1_000_000}MB unzipped`);
    this.name = 'ManifestTooLargeError';
  }
}

export interface DbtModel {
  /** The manifest's unique_id: "model.project.name", "model.project.name.v2" for a version. */
  id: string;
  name: string;
  /** The relation name in the warehouse (alias, else name). */
  relation: string;
  database: string | null;
  schema: string | null;
  materialized: string | null;
  description: string | null;
  /** Folder path under models/, e.g. ["marts", "finance"]. */
  folders: string[];
  /**
   * The model's file, relative to the dbt project (original_file_path), e.g.
   * "models/marts/dim_users.sql"; null for a model from a package, whose path
   * is relative to the package instead.
   */
  path: string | null;
  /** Names of the models and sources it selects from. */
  dependsOn: string[];
  /** unique_ids of the models and sources it selects from: the lineage graph's edges. */
  parents: string[];
  /** Documented columns. */
  columns: { name: string; description: string | null }[];
}

export interface DbtSource {
  /** The manifest's unique_id: "source.project.source_name.table". */
  id: string;
  sourceName: string;
  name: string;
  description: string | null;
}

export interface DbtRelationship {
  model: string;
  modelId: string;
  column: string;
  toModel: string;
  toColumn: string;
}

export interface DbtAcceptedValues {
  model: string;
  modelId: string;
  column: string;
  values: string[];
}

/** A generic data test (not_null, unique, relationships, dbt_utils.…) on a model or one of its columns. */
export interface DbtTest {
  /** The unique_id of the model it is attached to. */
  modelId: string;
  /** Null for a model-level test. */
  column: string | null;
  /** The test's name, with its package for one from a package: "unique", "dbt_utils.expression_is_true". */
  name: string;
}

export interface DbtMetric {
  name: string;
  label: string | null;
  description: string | null;
  /** MetricFlow type: simple, ratio, cumulative, derived, conversion. */
  type: string | null;
}

export interface DbtManifest {
  /** metadata.generated_at: when dbt wrote the manifest. */
  generatedAt: string | null;
  models: DbtModel[];
  sources: DbtSource[];
  relationships: DbtRelationship[];
  acceptedValues: DbtAcceptedValues[];
  tests: DbtTest[];
  metrics: DbtMetric[];
}

type Json = Record<string, unknown>;

const isObject = (v: unknown): v is Json => typeof v === 'object' && v !== null && !Array.isArray(v);
const text = (v: unknown): string | null => (typeof v === 'string' && v.trim() ? v.trim() : null);
const strings = (v: unknown): string[] => (Array.isArray(v) ? v.filter((x): x is string => typeof x === 'string') : []);

/** "model.project.name" -> "name"; "source.project.src.table" -> "src.table". */
function nodeName(uniqueId: string): string {
  const parts = uniqueId.split('.');
  return parts[0] === 'source' ? parts.slice(2).join('.') : (parts.at(-1) ?? uniqueId);
}

/** The model a ref() string names: ref('dim_users') or ref('pkg', 'dim_users'). */
function refTarget(value: unknown): string | null {
  const args = typeof value === 'string' ? /ref\(([^)]*)\)/.exec(value)?.[1] : undefined;
  if (!args) return null;
  const names = [...args.matchAll(/['"]([^'"]+)['"]/g)].map((m) => m[1]);
  return names.at(-1) ?? null;
}

/** A model's warehouse relation, qualified as far as the manifest knows it: "analytics.marts.fct_orders". */
export function qualifiedRelation(model: DbtModel): string {
  return [model.database, model.schema, model.relation].filter(Boolean).join('.');
}

/**
 * The model a warehouse table is: the one whose relation has the table's name
 * and, when the name is qualified (schema.table, database.schema.table), its
 * schema and database; for a bare name, else the model of that name.
 * Undefined when none fits, or several do.
 */
export function findModel(models: readonly DbtModel[], table: string): DbtModel | undefined {
  const parts = table.split('.').map((p) => p.toUpperCase());
  const [name, schema, database] = [parts.at(-1), parts.at(-2), parts.at(-3)];
  const same = (want: string | undefined, have: string | null) => !want || !have || have.toUpperCase() === want;
  let found = models.filter((m) => m.relation.toUpperCase() === name && same(schema, m.schema) && same(database, m.database));
  if (found.length === 0 && parts.length === 1) found = models.filter((m) => m.name.toUpperCase() === name);
  return found.length === 1 ? found[0] : undefined;
}

const gunzipAsync = promisify(gunzip);
const inflateRawAsync = promisify(inflateRaw);

/**
 * An uploaded manifest's text: gunzipped when it starts with the gzip magic
 * bytes, whatever its name. Unzipping stops at MANIFEST_MAX_BYTES
 * (ManifestTooLargeError), so a small upload can't expand into memory unbounded.
 * Plain JSON is decoded straight from the file, not copied to bytes first.
 */
export async function manifestText(file: Blob, maxBytes = MANIFEST_MAX_BYTES): Promise<string> {
  const magic = new Uint8Array(await file.slice(0, 2).arrayBuffer());
  if (magic[0] === 0x1f && magic[1] === 0x8b) {
    try {
      return (await gunzipAsync(new Uint8Array(await file.arrayBuffer()), { maxOutputLength: maxBytes })).toString('utf8');
    } catch (error) {
      if ((error as { code?: string }).code === 'ERR_BUFFER_TOO_LARGE') throw new ManifestTooLargeError();
      throw new Error('not a valid .gz file');
    }
  }
  if (file.size > maxBytes) throw new ManifestTooLargeError();
  return file.text();
}

const ZIP_END = 0x06054b50;
const ZIP_CENTRAL = 0x02014b50;
const ZIP_LOCAL = 0x04034b50;

/**
 * The manifest.json in a zip, as GitHub Actions artifacts download: the entry
 * named manifest.json, the shallowest if there are several (an artifact that
 * also bundles dbt_packages/ has other projects' manifests deeper down; on a
 * tie, the first). Read from the central directory, so
 * entries streamed with data descriptors work; stored and deflated entries
 * only, no zip64 or encryption, which artifact zips of one JSON file don't
 * use. Unzipping stops at `maxBytes` (ManifestTooLargeError).
 */
export async function manifestFromZip(zip: Buffer, maxBytes = MANIFEST_MAX_BYTES): Promise<string> {
  const corrupt = () => new Error('not a valid zip archive');
  let end = -1;
  // The end record is 22 bytes plus a comment of at most 64 KB.
  for (let i = zip.length - 22; i >= Math.max(0, zip.length - 22 - 0xffff); i--) {
    if (zip.readUInt32LE(i) === ZIP_END) {
      end = i;
      break;
    }
  }
  if (end < 0) throw corrupt();
  const count = zip.readUInt16LE(end + 10);
  let at = zip.readUInt32LE(end + 16);
  let entry: { depth: number; flags: number; method: number; compressedSize: number; size: number; local: number } | undefined;
  for (let n = 0; n < count; n++) {
    if (at + 46 > zip.length || zip.readUInt32LE(at) !== ZIP_CENTRAL) throw corrupt();
    const flags = zip.readUInt16LE(at + 8);
    const method = zip.readUInt16LE(at + 10);
    const compressedSize = zip.readUInt32LE(at + 20);
    const size = zip.readUInt32LE(at + 24);
    const nameLength = zip.readUInt16LE(at + 28);
    const local = zip.readUInt32LE(at + 42);
    const name = zip.toString('utf8', at + 46, at + 46 + nameLength);
    at += 46 + nameLength + zip.readUInt16LE(at + 30) + zip.readUInt16LE(at + 32);
    if (name !== 'manifest.json' && !name.endsWith('/manifest.json')) continue;
    const depth = name.split('/').length;
    if (!entry || depth < entry.depth) entry = { depth, flags, method, compressedSize, size, local };
  }
  if (!entry) throw new Error('the zip has no manifest.json');
  const { flags, method, compressedSize, size, local } = entry;
  if (flags & 1) throw new Error('the manifest in the zip is encrypted');
  if (size > maxBytes) throw new ManifestTooLargeError();
  if (local + 30 > zip.length || zip.readUInt32LE(local) !== ZIP_LOCAL) throw corrupt();
  const start = local + 30 + zip.readUInt16LE(local + 26) + zip.readUInt16LE(local + 28);
  const data = zip.subarray(start, start + compressedSize);
  if (data.length !== compressedSize) throw corrupt();
  if (method === 0) {
    // The header's size can understate the entry; the stored bytes are what would be returned.
    if (data.length > maxBytes) throw new ManifestTooLargeError();
    return data.toString('utf8');
  }
  if (method !== 8) throw new Error(`the manifest in the zip uses unsupported compression (method ${method})`);
  try {
    return (await inflateRawAsync(data, { maxOutputLength: maxBytes })).toString('utf8');
  } catch (error) {
    if ((error as { code?: string }).code === 'ERR_BUFFER_TOO_LARGE') throw new ManifestTooLargeError();
    throw corrupt();
  }
}

/** Parses manifest.json text. Throws only when it isn't a JSON object with a nodes map. */
export function parseDbtManifest(raw: string): DbtManifest {
  const manifest: unknown = JSON.parse(raw);
  if (!isObject(manifest) || !isObject(manifest.nodes)) throw new Error('Not a dbt manifest: no "nodes" map');

  const models: DbtModel[] = [];
  const relationships: DbtRelationship[] = [];
  const acceptedValues: DbtAcceptedValues[] = [];
  const tests: DbtTest[] = [];
  const modelNames = new Map<string, string>();
  // A model from a package has its file under that package, not the project.
  const project = isObject(manifest.metadata) ? text(manifest.metadata.project_name) : null;

  for (const [id, node] of Object.entries(manifest.nodes)) {
    if (!isObject(node)) continue;
    if (node.resource_type === 'model') {
      const name = text(node.name);
      if (!name) continue;
      modelNames.set(id, name);
      const config = isObject(node.config) ? node.config : {};
      const fqn = strings(node.fqn);
      const parents = (isObject(node.depends_on) ? strings(node.depends_on.nodes) : []).filter((d) => d.startsWith('model.') || d.startsWith('source.'));
      const packageName = text(node.package_name);
      models.push({
        id,
        name,
        relation: text(node.alias) ?? name,
        database: text(node.database),
        schema: text(node.schema),
        materialized: text(config.materialized),
        description: text(node.description),
        // fqn is [project, ...folders, name].
        folders: fqn.slice(1, -1),
        path: project && packageName && packageName !== project ? null : text(node.original_file_path),
        dependsOn: parents.map(nodeName),
        parents,
        columns: isObject(node.columns)
          ? Object.entries(node.columns).flatMap(([key, c]) => (isObject(c) ? [{ name: text(c.name) ?? key, description: text(c.description) }] : []))
          : [],
      });
    }
  }

  for (const node of Object.values(manifest.nodes)) {
    if (!isObject(node) || node.resource_type !== 'test' || !isObject(node.test_metadata)) continue;
    const kwargs = isObject(node.test_metadata.kwargs) ? node.test_metadata.kwargs : {};
    const modelId = typeof node.attached_node === 'string' ? node.attached_node : '';
    const attached = modelNames.get(modelId);
    const column = text(node.column_name) ?? text(kwargs.column_name);
    const testName = text(node.test_metadata.name);
    if (attached && testName) {
      const namespace = text(node.test_metadata.namespace);
      tests.push({ modelId, column, name: namespace ? `${namespace}.${testName}` : testName });
    }
    if (!attached || !column) continue;
    if (node.test_metadata.name === 'relationships') {
      const toModel = refTarget(kwargs.to);
      const toColumn = text(kwargs.field);
      if (toModel && toColumn) relationships.push({ model: attached, modelId, column, toModel, toColumn });
    } else if (node.test_metadata.name === 'accepted_values') {
      const values = Array.isArray(kwargs.values) ? kwargs.values.filter((v) => v !== null && v !== undefined).map(String) : [];
      if (values.length > 0) acceptedValues.push({ model: attached, modelId, column, values });
    }
  }

  const sources: DbtSource[] = isObject(manifest.sources)
    ? Object.entries(manifest.sources).flatMap(([id, s]) => {
        if (!isObject(s)) return [];
        const sourceName = text(s.source_name);
        const name = text(s.name);
        return sourceName && name ? [{ id, sourceName, name, description: text(s.source_description) ?? text(s.description) }] : [];
      })
    : [];

  const metrics: DbtMetric[] = isObject(manifest.metrics)
    ? Object.values(manifest.metrics).flatMap((m) => {
        if (!isObject(m)) return [];
        const name = text(m.name);
        return name ? [{ name, label: text(m.label), description: text(m.description), type: text(m.type) }] : [];
      })
    : [];

  const generatedAt = isObject(manifest.metadata) ? text(manifest.metadata.generated_at) : null;
  return { generatedAt, models, sources, relationships, acceptedValues, tests, metrics };
}
