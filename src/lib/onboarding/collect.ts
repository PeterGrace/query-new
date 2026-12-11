import { validateReadOnlyQuery } from '@/lib/warehouse/adapters/snowflake/queries';
import type { DimensionProfile, MetadataSemanticView, MetadataTable, SemanticViewMember, WarehouseMetadata } from './types';

// Reads what the onboarding drafter needs from the warehouse: schemas, tables,
// columns, comments, row-count estimates, semantic views, and the value sets of
// low-cardinality semantic-view dimensions. Metadata only, apart from those
// profiles, and every statement passes the read-only SQL guard and a budget.
// The Snowflake adapter runs it as its catalog snapshot (WarehouseClient.snapshot).

/** Runs one statement and returns its rows. */
export type MetadataQuery = (sql: string) => Promise<Record<string, unknown>[]>;

export interface CollectLimits {
  /** Statements in total, profiles included. */
  maxQueries: number;
  /** Wall-clock budget for the whole collection. */
  timeoutMs: number;
  maxTables: number;
  maxColumns: number;
  maxSemanticViews: number;
  /** Dimensions profiled in total. */
  maxProfiles: number;
  /** A dimension with more distinct values than this is not low-cardinality: its values are not kept. */
  maxProfileValues: number;
}

export const DEFAULT_COLLECT_LIMITS: CollectLimits = {
  maxQueries: 120,
  timeoutMs: 5 * 60_000,
  maxTables: 2_000,
  maxColumns: 20_000,
  maxSemanticViews: 20,
  maxProfiles: 40,
  maxProfileValues: 20,
};

/** Per-statement limit, enforced by Snowflake (STATEMENT_TIMEOUT_IN_SECONDS) and, as a backstop, by the adapter's snowflakeMetadataQuery. */
export const STATEMENT_TIMEOUT_SECONDS = 60;

export interface CollectOptions {
  limits?: Partial<CollectLimits>;
  /** Schemas whose columns are not read (personal dbt schemas, sandboxes). Their tables are still listed. */
  skipColumnsOf?: (schema: string) => boolean;
  onProgress?: (message: string) => void;
  now?: () => number;
}

class BudgetExhausted extends Error {}

/** "IDENT" with embedded quotes doubled: the name exactly as Snowflake returned it. */
export function quoteIdent(name: string): string {
  return `"${name.replace(/"/g, '""')}"`;
}

/** A Snowflake string literal (it honours backslash escapes). */
export function quoteLiteral(value: string): string {
  return `'${value.replace(/\\/g, '\\\\').replace(/'/g, "''")}'`;
}

/** A column of a result row, matched ignoring case: SHOW returns lower-case names, INFORMATION_SCHEMA upper-case. */
function col(row: Record<string, unknown>, name: string): unknown {
  if (name in row) return row[name];
  const key = Object.keys(row).find((k) => k.toLowerCase() === name.toLowerCase());
  return key === undefined ? undefined : row[key];
}

function str(row: Record<string, unknown>, name: string): string | null {
  const value = col(row, name);
  return value === null || value === undefined || value === '' ? null : String(value);
}

// Text-typed dimensions whose names suggest a closed set; ids, names, free text and timestamps are not profiled.
const PROFILE_TYPES = /^(VARCHAR|TEXT|STRING|CHAR|BOOLEAN)/i;
const NOT_A_CATEGORY = /(^|_)(ID|KEY|UUID|EMAIL|NAME|URL|URI|DESCRIPTION|COMMENT|NOTE|NOTES|TITLE|ADDRESS|PHONE|IP|DOMAIN|TOKEN|HASH)$|_(AT|DATE|TIME|TS)$/i;

/** Whether a semantic-view dimension is worth profiling for its value set. */
export function looksCategorical(dimension: SemanticViewMember): boolean {
  if (dimension.dataType && !PROFILE_TYPES.test(dimension.dataType)) return false;
  return !NOT_A_CATEGORY.test(dimension.name);
}

/**
 * Collects the warehouse metadata of the connection's current database.
 * Throws when the database, its schemas or its tables can't be read; semantic
 * views and profiles are best effort, and a limit hit there is recorded in
 * `notes` rather than failing the run.
 */
export async function collectWarehouseMetadata(run: MetadataQuery, options: CollectOptions = {}): Promise<WarehouseMetadata> {
  const limits = { ...DEFAULT_COLLECT_LIMITS, ...options.limits };
  const now = options.now ?? Date.now;
  const deadline = now() + limits.timeoutMs;
  const progress = options.onProgress ?? (() => {});
  const notes: string[] = [];
  let queries = 0;

  const query = async (sql: string) => {
    // Defence in depth: every statement here is built by this module, never from input.
    if (!validateReadOnlyQuery(sql)) throw new Error(`Refused a statement that is not read-only: ${sql.slice(0, 80)}`);
    if (queries >= limits.maxQueries) throw new BudgetExhausted(`the query budget (${limits.maxQueries}) was used up`);
    if (now() > deadline) throw new BudgetExhausted(`the time budget (${Math.round(limits.timeoutMs / 1000)}s) ran out`);
    queries++;
    return run(sql);
  };

  progress('Reading the current database');
  const [current] = await query('SELECT CURRENT_DATABASE() AS DATABASE_NAME, CURRENT_SCHEMA() AS SCHEMA_NAME');
  const database = current && str(current, 'DATABASE_NAME');
  if (!database) throw new Error('The warehouse connection has no current database: set one in the warehouse settings');
  const defaultSchema = current ? str(current, 'SCHEMA_NAME') : null;
  const db = quoteIdent(database);

  progress('Listing schemas');
  const schemas = (await query(`SHOW SCHEMAS IN DATABASE ${db}`))
    .map((row) => ({ name: str(row, 'name') ?? '', comment: str(row, 'comment') }))
    .filter((s) => s.name && s.name.toUpperCase() !== 'INFORMATION_SCHEMA');

  progress('Listing tables');
  const tableRows = await query(
    `SELECT TABLE_SCHEMA, TABLE_NAME, TABLE_TYPE, ROW_COUNT, COMMENT FROM ${db}.INFORMATION_SCHEMA.TABLES ` +
      `WHERE TABLE_SCHEMA <> 'INFORMATION_SCHEMA' ORDER BY TABLE_SCHEMA, TABLE_NAME LIMIT ${limits.maxTables + 1}`,
  );
  if (tableRows.length > limits.maxTables) notes.push(`Only the first ${limits.maxTables} tables (by schema and name) were read.`);
  const tables: MetadataTable[] = tableRows.slice(0, limits.maxTables).map((row) => {
    const rowCount = col(row, 'ROW_COUNT');
    return {
      schema: str(row, 'TABLE_SCHEMA') ?? '',
      name: str(row, 'TABLE_NAME') ?? '',
      type: str(row, 'TABLE_TYPE') ?? 'BASE TABLE',
      rowCount: rowCount === null || rowCount === undefined ? null : Number(rowCount),
      comment: str(row, 'COMMENT'),
      columns: [],
    };
  });

  const describedSchemas = [...new Set(tables.map((t) => t.schema))].filter((s) => !options.skipColumnsOf?.(s));
  if (describedSchemas.length > 0) {
    progress('Reading columns');
    const columnRows = await query(
      `SELECT TABLE_SCHEMA, TABLE_NAME, COLUMN_NAME, DATA_TYPE, COMMENT FROM ${db}.INFORMATION_SCHEMA.COLUMNS ` +
        `WHERE TABLE_SCHEMA IN (${describedSchemas.map(quoteLiteral).join(', ')}) ` +
        `ORDER BY TABLE_SCHEMA, TABLE_NAME, ORDINAL_POSITION LIMIT ${limits.maxColumns + 1}`,
    );
    if (columnRows.length > limits.maxColumns) notes.push(`Only the first ${limits.maxColumns} columns were read; later tables have none listed.`);
    const bySchemaTable = new Map(tables.map((t) => [`${t.schema}.${t.name}`, t]));
    for (const row of columnRows.slice(0, limits.maxColumns)) {
      const table = bySchemaTable.get(`${str(row, 'TABLE_SCHEMA')}.${str(row, 'TABLE_NAME')}`);
      table?.columns.push({ name: str(row, 'COLUMN_NAME') ?? '', dataType: str(row, 'DATA_TYPE') ?? '', comment: str(row, 'COMMENT') });
    }
  }

  const semanticViews: MetadataSemanticView[] = [];
  const profiles: DimensionProfile[] = [];
  try {
    progress('Listing semantic views');
    let viewRows: Record<string, unknown>[] = [];
    try {
      viewRows = await query(`SHOW SEMANTIC VIEWS IN DATABASE ${db}`);
    } catch (error) {
      if (error instanceof BudgetExhausted) throw error;
      notes.push(`Semantic views could not be listed (${message(error)}).`);
    }
    if (viewRows.length > limits.maxSemanticViews) notes.push(`Only ${limits.maxSemanticViews} of ${viewRows.length} semantic views were described.`);
    for (const [i, row] of viewRows.slice(0, limits.maxSemanticViews).entries()) {
      const schema = str(row, 'schema_name') ?? '';
      const name = str(row, 'name') ?? '';
      progress(`Describing semantic view ${i + 1} of ${Math.min(viewRows.length, limits.maxSemanticViews)}`);
      try {
        const described = await query(`DESCRIBE SEMANTIC VIEW ${db}.${quoteIdent(schema)}.${quoteIdent(name)}`);
        semanticViews.push({ schema, name, comment: str(row, 'comment'), ...mapSemanticViewDescription(described) });
      } catch (error) {
        if (error instanceof BudgetExhausted) throw error;
        notes.push(`Semantic view ${schema}.${name} could not be described (${message(error)}).`);
      }
    }

    const candidates = semanticViews.flatMap((view) =>
      view.dimensions.filter(looksCategorical).map((dimension) => ({ view, dimension })),
    );
    if (candidates.length > limits.maxProfiles) notes.push(`Only ${limits.maxProfiles} of ${candidates.length} candidate dimensions were profiled.`);
    for (const [i, { view, dimension }] of candidates.slice(0, limits.maxProfiles).entries()) {
      progress(`Profiling dimension ${i + 1} of ${Math.min(candidates.length, limits.maxProfiles)}`);
      const viewName = `${database}.${view.schema}.${view.name}`;
      const member = dimension.table ? `${quoteIdent(dimension.table)}.${quoteIdent(dimension.name)}` : quoteIdent(dimension.name);
      try {
        // A dimensions-only SEMANTIC_VIEW query returns each distinct value once;
        // one row past the limit says the set is not small.
        const rows = await query(
          `SELECT * FROM SEMANTIC_VIEW(${db}.${quoteIdent(view.schema)}.${quoteIdent(view.name)} DIMENSIONS ${member}) LIMIT ${limits.maxProfileValues + 1}`,
        );
        if (rows.length > limits.maxProfileValues) continue;
        const values = rows
          .map((r) => Object.values(r)[0])
          .filter((v) => v !== null && v !== undefined && String(v).trim() !== '')
          .map(String)
          .sort();
        if (values.length > 0) profiles.push({ semanticView: viewName, table: dimension.table, dimension: dimension.name, values });
      } catch (error) {
        if (error instanceof BudgetExhausted) throw error;
        notes.push(`Dimension ${dimension.name} of ${viewName} could not be profiled (${message(error)}).`);
      }
    }
  } catch (error) {
    if (!(error instanceof BudgetExhausted)) throw error;
    notes.push(`Collection stopped early: ${error.message}.`);
  }

  return { database, defaultSchema, schemas, tables, semanticViews, profiles, notes, queries };
}

function message(error: unknown): string {
  return (error instanceof Error ? error.message : String(error)).slice(0, 200);
}

/**
 * DESCRIBE SEMANTIC VIEW returns one row per property (object_kind,
 * object_name, parent_entity, property, property_value); fold them into
 * logical tables (with their base table), dimensions and metrics. PRIVATE
 * metrics are left out: they can't be queried, only used by other metrics.
 */
export function mapSemanticViewDescription(rows: Record<string, unknown>[]): Pick<MetadataSemanticView, 'tables' | 'dimensions' | 'metrics'> {
  const tables = new Map<string, { name: string; base: Record<string, string> }>();
  const members = { DIMENSION: new Map<string, SemanticViewMember>(), METRIC: new Map<string, SemanticViewMember>() };
  const privateMembers = new Set<SemanticViewMember>();
  for (const row of rows) {
    const kind = (str(row, 'object_kind') ?? '').toUpperCase();
    const name = str(row, 'object_name');
    const property = (str(row, 'property') ?? '').toUpperCase();
    const value = str(row, 'property_value');
    if (!name) continue;
    if (kind === 'TABLE') {
      const table = tables.get(name) ?? { name, base: {} };
      if (value) table.base[property] = value;
      tables.set(name, table);
      continue;
    }
    const target = kind === 'DIMENSION' ? members.DIMENSION : kind === 'METRIC' || kind === 'DERIVED_METRIC' ? members.METRIC : null;
    if (!target) continue;
    const parent = str(row, 'parent_entity');
    const key = `${parent ?? ''}.${name}`;
    const member = target.get(key) ?? { name, table: parent, dataType: null, comment: null, expression: null };
    if (property === 'DATA_TYPE') member.dataType = value;
    if (property === 'COMMENT') member.comment = value;
    if (property === 'EXPRESSION') member.expression = value;
    if (property === 'ACCESS_MODIFIER' && value?.toUpperCase() === 'PRIVATE') privateMembers.add(member);
    target.set(key, member);
  }
  return {
    tables: [...tables.values()].map(({ name, base }) => {
      const parts = [base.BASE_TABLE_DATABASE_NAME, base.BASE_TABLE_SCHEMA_NAME, base.BASE_TABLE_NAME];
      return { name, baseTable: parts.every(Boolean) ? parts.join('.') : null };
    }),
    dimensions: [...members.DIMENSION.values()],
    metrics: [...members.METRIC.values()].filter((m) => !privateMembers.has(m)),
  };
}
