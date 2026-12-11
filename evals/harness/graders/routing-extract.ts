import { canonicalToolName, RUN_SQL_TOOL } from '../../../src/lib/agent/tool-names';
import type { EvalTrace } from '../types';

/**
 * The models/tables an agent run touched, bucketed by the signal that revealed
 * them. The routing grader picks which buckets are authoritative per layer
 * (marts route via Snowflake; int_/stg_ route via dbt tools).
 */
export interface ReferencedModels {
  /** Leaf identifiers from run_sql (and dashboard widget `query`) FROM/JOIN clauses. */
  sqlTables: string[];
  /** Cube names from SEMANTIC_VIEW(<cube> ...). */
  cubes: string[];
  /** Tables passed to describe_table — weak physical-table interaction. */
  describedTables: string[];
  /** Model names read via get_dbt_file / search_dbt_code. */
  dbtModels: string[];
  /** The connections run_sql and describe_table named (org with two or more, W.9), in first-use order. */
  connections: string[];
  /** Deduped union of all of the above (normalized leaves). */
  all: string[];
}

/** SQL keywords / pseudo-tables a FROM/JOIN capture might pick up — never real models. */
const NON_TABLE_TOKENS = new Set([
  'semantic_view',
  'table',
  'lateral',
  'values',
  'unnest',
  'flatten',
  'select',
  // INFORMATION_SCHEMA / SHOW metadata objects — discovery, not routing.
  'tables',
  'columns',
  'views',
  'schemata',
  'information_schema',
  'show',
  'dual',
]);

/**
 * Remove comments and string literals before identifier parsing. Without this,
 * the FROM/JOIN regex matches words inside `-- get tokens from their pool` or
 * string literals, polluting the table list (e.g. "their", "them").
 */
function stripSqlNoise(sql: string): string {
  // Single left-to-right pass: whichever token opens first at a given position
  // wins, so a string literal containing `/*` isn't misread as a block-comment
  // opener (and a comment containing `'` isn't misread as a string). Sequential
  // per-kind replaces can't get this right regardless of ordering.
  return sql.replace(/'(?:[^']|'')*'|--[^\n]*|\/\*[\s\S]*?\*\//g, ' ');
}

/**
 * Reduce a raw table reference to the leaf identifier we match on:
 * lowercase, unquoted, no db/schema prefix, no file extension.
 *   RAW.APP_EVENTS.PAGE_VIEW_TRANSACTIONS               -> page_view_transactions
 *   analytics.marts.fact_x                              -> fact_x
 *   "source: app_events.page_view_..."                  -> page_view_...
 *   .../intermediate/int_stripe__subscriptions.sql      -> int_stripe__subscriptions
 */
export function normalizeName(raw: string): string {
  let s = raw.trim().toLowerCase();
  // "source: schema.table" -> "schema.table"
  if (s.includes(':')) s = s.slice(s.indexOf(':') + 1).trim();
  // strip quotes/backticks anywhere
  s = s.replace(/["'`]/g, '');
  // file path -> basename
  if (s.includes('/')) s = s.slice(s.lastIndexOf('/') + 1);
  // strip a model file extension
  s = s.replace(/\.(sql|yml|yaml)$/, '');
  // db/schema prefix -> leaf (last dotted segment)
  if (s.includes('.')) s = s.slice(s.lastIndexOf('.') + 1);
  return s.trim();
}

/**
 * Collect CTE names declared by `WITH x AS (` / `, y AS (`, including the
 * column-list form `x (a, b) AS (`, so they aren't counted as tables.
 */
function cteNames(sql: string): Set<string> {
  const names = new Set<string>();
  // `with recursive` — skip the RECURSIVE keyword so the actual CTE name is captured.
  const re = /(?:\bwith(?:\s+recursive)?|,)\s+("?[\w$]+"?)\s*(?:\([^)]*\))?\s+as\s*\(/gi;
  let m: RegExpExecArray | null;
  while ((m = re.exec(sql)) !== null) names.add(normalizeName(m[1]));
  return names;
}

/**
 * Cube names from SEMANTIC_VIEW(<cube> DIMENSIONS ... METRICS ...). Multiline,
 * case-insensitive. The identifier class includes quotes: the prompt's own
 * reference queries quote every column (`"DIM_DATE"`), so the agent sometimes
 * quotes the view too — `SEMANTIC_VIEW("ANALYTICS"."MARTS"."CUBE_X" …)` is the
 * same route as the bare form, and dropping it scored a correct cube run 0.
 */
function extractCubes(sql: string): string[] {
  const out: string[] = [];
  const re = /semantic_view\s*\(\s*([\w$."'`]+)/gi;
  let m: RegExpExecArray | null;
  while ((m = re.exec(sql)) !== null) out.push(normalizeName(m[1]));
  return out;
}

/** An identifier (possibly db.schema-qualified and/or quoted) at the head of a slice. */
const IDENTIFIER_HEAD = /^[\w$."'`]+/;

/**
 * Tokens that terminate a FROM/JOIN table list — a real clause keyword can
 * never be the table's alias, so seeing one ends the list rather than being
 * consumed as an alias.
 */
const CLAUSE_KEYWORDS = new Set([
  'where', 'group', 'order', 'having', 'qualify', 'limit', 'offset', 'fetch',
  'union', 'intersect', 'except', 'minus', 'on', 'using', 'join', 'inner',
  'left', 'right', 'full', 'cross', 'natural', 'lateral', 'window', 'pivot',
  'unpivot', 'sample', 'tablesample', 'connect', 'start', 'match_recognize',
]);

function skipSpace(sql: string, from: number): number {
  let i = from;
  while (i < sql.length && /\s/.test(sql[i])) i++;
  return i;
}

/**
 * Walk the comma-separated table list that follows one FROM/JOIN keyword and
 * return every raw reference in it. Old-style joins put real tables *after* the
 * first comma (`FROM dim_customers c, dim_account_status s WHERE …`), so
 * reading only the first identifier dropped the expected table and scored the
 * case 0. Stops at the first token that isn't `<table> [alias] ,`.
 */
function tableListAt(sql: string, start: number): string[] {
  const refs: string[] = [];
  let i = skipSpace(sql, start);
  for (;;) {
    // No identifier here means a subquery `FROM (SELECT …)` or end of statement.
    const ident = IDENTIFIER_HEAD.exec(sql.slice(i));
    if (!ident) break;
    i += ident[0].length;
    // A `(` immediately after the identifier means a function call (SEMANTIC_VIEW, FLATTEN, TABLE).
    if (sql[i] === '(') break;
    refs.push(ident[0]);
    i = skipSpace(sql, i);
    // Consume an optional alias (`AS x` or a bare `x`); only a comma continues the list.
    const alias = /^(?:as\s+)?([\w$"]+)/i.exec(sql.slice(i));
    if (alias && !CLAUSE_KEYWORDS.has(alias[1].replace(/"/g, '').toLowerCase())) {
      i = skipSpace(sql, i + alias[0].length);
    }
    if (sql[i] !== ',') break;
    i = skipSpace(sql, i + 1);
  }
  return refs;
}

/** Real table leaves from FROM/JOIN, excluding subqueries, function calls, and CTEs. */
function extractFromTables(sql: string): string[] {
  const ctes = cteNames(sql);
  const out: string[] = [];
  const re = /\b(?:from|join)\s+/gi;
  let m: RegExpExecArray | null;
  while ((m = re.exec(sql)) !== null) {
    for (const raw of tableListAt(sql, m.index + m[0].length)) {
      const unquoted = raw.replace(/["'`]/g, '');
      // SNOWFLAKE.ACCOUNT_USAGE / ORGANIZATION_USAGE views are diagnostics, not routing.
      // Filter on the schema segment so every view (query_history, login_history, …) is covered.
      if (/(?:^|\.)(?:account_usage|organization_usage)\./i.test(unquoted)) continue;
      const leaf = normalizeName(raw);
      if (!leaf || NON_TABLE_TOKENS.has(leaf)) continue;
      // A CTE shadows only a BARE reference: `FROM analytics.marts.t` is the
      // physical table even when a CTE in the same query is also named `t`.
      if (!unquoted.includes('.') && ctes.has(leaf)) continue;
      out.push(leaf);
    }
  }
  return out;
}

/** dbt model leaves referenced by a search_dbt_code query string (model-name-shaped tokens only). */
function extractModelTokens(text: string): string[] {
  const out: string[] = [];
  const re = /\b(?:int|stg|fact|dim|cube)_[a-z0-9_$]+/gi;
  let m: RegExpExecArray | null;
  while ((m = re.exec(text)) !== null) out.push(normalizeName(m[0]));
  return out;
}

function uniq(xs: string[]): string[] {
  return [...new Set(xs.filter((x) => x.length > 0))];
}

/**
 * Pull every model/table the agent referenced from its tool calls. Reads the
 * trace regardless of run status — a failed query against a nonexistent int_*
 * table is still routing evidence.
 */
export function extractReferencedModels(trace: EvalTrace): ReferencedModels {
  const sqlTables: string[] = [];
  const cubes: string[] = [];
  const describedTables: string[] = [];
  const dbtModels: string[] = [];
  const connections: string[] = [];

  for (const call of trace.toolCalls) {
    const input = (call.input ?? {}) as Record<string, unknown>;
    // A trace from before the rename names run_sql query_snowflake (tool-names.ts).
    const name = canonicalToolName(call.name);
    if ((name === RUN_SQL_TOOL || name === 'describe_table') && typeof input.connection === 'string') connections.push(input.connection);
    switch (name) {
      case RUN_SQL_TOOL:
      // Dashboard mode: the SQL saved on a widget is what actually ships, so it
      // is routing evidence on the same footing as an exploratory query.
      case 'add_dashboard_widget':
      case 'update_dashboard_widget': {
        const sqlField = name === RUN_SQL_TOOL ? input.sql : input.query;
        const raw = typeof sqlField === 'string' ? sqlField : '';
        if (!raw) break;
        const sql = stripSqlNoise(raw);
        sqlTables.push(...extractFromTables(sql));
        cubes.push(...extractCubes(sql));
        break;
      }
      case 'describe_table': {
        if (typeof input.table === 'string') describedTables.push(normalizeName(input.table));
        break;
      }
      case 'get_dbt_file': {
        if (typeof input.path === 'string') dbtModels.push(normalizeName(input.path));
        break;
      }
      case 'search_dbt_code': {
        if (typeof input.query === 'string') dbtModels.push(...extractModelTokens(input.query));
        break;
      }
    }
  }

  const u = { sqlTables: uniq(sqlTables), cubes: uniq(cubes), describedTables: uniq(describedTables), dbtModels: uniq(dbtModels) };
  return { ...u, all: uniq([...u.sqlTables, ...u.cubes, ...u.describedTables, ...u.dbtModels]), connections: uniq(connections) };
}

/** Does any referenced leaf match the (normalized) expected table? */
export function matchesExpected(referenced: string[], expected: string): boolean {
  const want = normalizeName(expected);
  return referenced.some((r) => r === want);
}

/**
 * Whether an expected target is queryable Snowflake data (marts/cube/dim/fact,
 * or a raw `source:` table) versus a dbt-only model (`int_*`/`stg_*`) that only
 * exists in the dbt project. Drives which referenced signal counts as the
 * correct route for that table — the agent reaches queryable data via SQL and
 * dbt-only models via the dbt tools.
 */
export function isQueryableExpected(raw: string): boolean {
  const r = raw.trim().toLowerCase();
  if (r.startsWith('source:')) return true; // raw source table — queryable in Snowflake
  const leaf = normalizeName(raw);
  if (leaf.startsWith('int_') || leaf.startsWith('stg_')) return false;
  return true; // marts (fact_/dim_/cube_) + un-prefixed reverse-ETL tables
}
