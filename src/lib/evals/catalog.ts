import { createHash } from 'node:crypto';
import { existsSync, readFileSync } from 'node:fs';
import path from 'node:path';
import { z } from 'zod';
import { resolvePackLocation } from '../org-config/pack';
import type { GradableCase } from './types';

// Server-only: the case catalog of a repo eval pack (packs/<pack>/evals/catalog.json).
// `npm run eval:catalog` writes it from the pack's case files (evals/harness/catalog-gen.ts);
// the app reads it to show the pack's cases on the Evals page, and an edit made
// there is an override tied to the case's hash. The harness hashes the live case
// the same way at run time, so an override applies only while the case in the
// repo is unchanged. Relative imports: the eval harness loads this too.

/** The catalog file inside a pack. */
export const CATALOG_FILE = 'evals/catalog.json';

/** What a case file reads from the environment, as the catalog pass sets it (see envDerivedFields). */
export function envPlaceholder(name: string): string {
  return `<from env: ${name}>`;
}

const ENV_PLACEHOLDER = /<from env: ([A-Z][A-Z0-9_]*)>/g;

/**
 * A case as the harness runs it: what the graders read, plus the harness-only
 * fields. Structural, so the harness's EvalCase (evals/harness/types.ts) fits.
 */
export interface CatalogCaseInput extends GradableCase {
  history?: { role: 'user' | 'assistant'; content: string }[];
  expectWorkflow?: {
    nameMatches?: RegExp;
    toolsMustInclude?: string[];
    toolsMustNotInclude?: string[];
    systemPromptMinWords?: number;
    systemPromptMustMatch?: RegExp[];
  };
}

/**
 * JSON-safe form of a value for hashing: object keys sorted, undefined dropped
 * (as JSON.stringify does), a RegExp as "/source/flags", a function as its
 * source text.
 */
function canonical(value: unknown): unknown {
  if (value instanceof RegExp) return String(value);
  if (typeof value === 'function') return value.toString();
  if (Array.isArray(value)) return value.map((v) => (v === undefined ? null : canonical(v)));
  if (value && typeof value === 'object') {
    const out: Record<string, unknown> = {};
    for (const key of Object.keys(value).sort()) {
      const v = (value as Record<string, unknown>)[key];
      if (v !== undefined) out[key] = canonical(v);
    }
    return out;
  }
  return value;
}

/**
 * A stable content hash of a case: every field, the harness-only ones too, so
 * any change to the case in the repo changes it. Key order doesn't matter;
 * a changed pattern or function body does. 16 hex chars of sha256.
 */
export function evalCaseHash(evalCase: object): string {
  return createHash('sha256').update(JSON.stringify(canonical(evalCase))).digest('hex').slice(0, 16);
}

const pattern = (p: RegExp | string): string => String(p);

/** Env var names behind envPlaceholder values in the case, by top-level field. */
function envDerivedFields(evalCase: object): Map<string, string[]> {
  const fields = new Map<string, string[]>();
  for (const [field, value] of Object.entries(canonical(evalCase) as Record<string, unknown>)) {
    const names = [...JSON.stringify(value).matchAll(ENV_PLACEHOLDER)].map((m) => m[1]);
    if (names.length > 0) fields.set(field, [...new Set(names)]);
  }
  return fields;
}

const referenceSqlSchema = z.strictObject({
  sql: z.string(),
  /** "code": the value comes from a function, its source in `extractCode`. Absent: the first row's figure. */
  extract: z.literal('code').optional(),
  extractCode: z.string().optional(),
  tolerance: z.number().optional(),
  /** The org connection it runs on; absent: the default. */
  connection: z.string().optional(),
});

const kpiSchema = z.strictObject({
  name: z.string(),
  /** "/pattern/flags", or a plain column name. */
  column: z.string(),
  tolerance: z.strictObject({ abs: z.number().optional(), rel: z.number().optional() }).optional(),
  unit: z.string().optional(),
  ratio: z.literal(true).optional(),
  value: z.number().optional(),
  referenceSql: referenceSqlSchema.omit({ tolerance: true }).optional(),
});

export const RepoCatalogEntrySchema = z.strictObject({
  id: z.string(),
  /** The chat case a dashboard mirror (`<id>@dashboard`, evals/harness/modes.ts) was made from. */
  mirrorOf: z.string().optional(),
  mode: z.enum(['analytics', 'dashboard', 'builder']),
  /** The case file that runs it, repo-relative. */
  file: z.string(),
  prompt: z.string(),
  history: z.array(z.strictObject({ role: z.enum(['user', 'assistant']), content: z.string() })).optional(),
  /** Patterns as "/re/flags", as matchers.ts reads them. */
  expectedFacts: z.array(z.string()).optional(),
  expectKpis: z.array(kpiSchema).optional(),
  expectTools: z
    .strictObject({
      mustCall: z.array(z.string()).optional(),
      mustNotCall: z.array(z.string()).optional(),
      before: z.array(z.tuple([z.string(), z.string()])).optional(),
      sqlMustMatch: z.array(z.string()).optional(),
    })
    .optional(),
  expectWidgets: z
    .strictObject({
      sqlMustMatch: z.array(z.string()).optional(),
      sqlMustNotMatch: z.array(z.string()).optional(),
      custom: z.array(z.strictObject({ name: z.string().optional(), code: z.string() })).optional(),
    })
    .optional(),
  /** Builder cases: what the saved workflow must look like. */
  expectWorkflow: z
    .strictObject({
      nameMatches: z.string().optional(),
      toolsMustInclude: z.array(z.string()).optional(),
      toolsMustNotInclude: z.array(z.string()).optional(),
      systemPromptMinWords: z.number().optional(),
      systemPromptMustMatch: z.array(z.string()).optional(),
    })
    .optional(),
  referenceSql: referenceSqlSchema.optional(),
  judgeRubric: z.string().optional(),
  weight: z.number().optional(),
  passThreshold: z.number().optional(),
  /** False when the run-time case isn't what the catalog shows (envDerived), so an override could never match. */
  editable: z.boolean(),
  notEditableReason: z.string().optional(),
  /** Env vars the case's fields come from at run time; the catalog shows envPlaceholder values. */
  envDerived: z.array(z.string()).optional(),
  /** evalCaseHash of the case as the harness runs it. */
  hash: z.string(),
});

export type RepoCatalogEntry = z.infer<typeof RepoCatalogEntrySchema>;

/** A case file with its own runner (not runAndGrade): listed by count only, never editable. */
export const OtherSuiteSchema = z.strictObject({
  file: z.string(),
  runner: z.string(),
  caseCount: z.number().int().nonnegative(),
  note: z.string(),
});

export type OtherSuite = z.infer<typeof OtherSuiteSchema>;

export const RepoCatalogSchema = z.strictObject({
  pack: z.string(),
  generatedBy: z.literal('npm run eval:catalog'),
  cases: z.array(RepoCatalogEntrySchema),
  otherSuites: z.array(OtherSuiteSchema),
});

export type RepoCatalog = z.infer<typeof RepoCatalogSchema>;

export interface SerializeMeta {
  /** The case file that runs the case, repo-relative. */
  file: string;
  /** The chat case's id, for a dashboard mirror. */
  mirrorOf?: string;
}

function serializeReferenceSql(ref: { sql: string; extract?: (rows: Record<string, unknown>[]) => number; tolerance?: number; connection?: string }) {
  return {
    sql: ref.sql,
    ...(ref.extract && { extract: 'code' as const, extractCode: ref.extract.toString() }),
    ...(ref.tolerance !== undefined && { tolerance: ref.tolerance }),
    ...(ref.connection !== undefined && { connection: ref.connection }),
  };
}

/**
 * The catalog entry for a case: its fields in JSON form (patterns as
 * "/re/flags", functions as source text) and its hash. A case with a field
 * set from the environment (envPlaceholder) is not editable: the run-time
 * value, and so the hash, differs from the catalog's.
 */
export function serializeEvalCase(evalCase: CatalogCaseInput, meta: SerializeMeta): RepoCatalogEntry {
  const c = evalCase;
  const envFields = envDerivedFields(c);
  const envDerived = [...new Set([...envFields.values()].flat())].sort();
  const entry: RepoCatalogEntry = {
    id: c.id,
    ...(meta.mirrorOf !== undefined && { mirrorOf: meta.mirrorOf }),
    mode: c.mode,
    file: meta.file,
    prompt: c.prompt,
    ...(c.history && { history: c.history.map(({ role, content }) => ({ role, content })) }),
    ...(c.expectedFacts && { expectedFacts: c.expectedFacts.map(pattern) }),
    ...(c.expectKpis && {
      expectKpis: c.expectKpis.map((k) => ({
        name: k.name,
        column: pattern(k.column),
        ...(k.tolerance && { tolerance: k.tolerance }),
        ...(k.unit !== undefined && { unit: k.unit }),
        ...(k.ratio && { ratio: k.ratio }),
        ...(k.value !== undefined && { value: k.value }),
        ...(k.referenceSql && { referenceSql: serializeReferenceSql(k.referenceSql) }),
      })),
    }),
    ...(c.expectTools && {
      expectTools: {
        ...(c.expectTools.mustCall && { mustCall: c.expectTools.mustCall }),
        ...(c.expectTools.mustNotCall && { mustNotCall: c.expectTools.mustNotCall }),
        ...(c.expectTools.before && { before: c.expectTools.before }),
        ...(c.expectTools.sqlMustMatch && { sqlMustMatch: c.expectTools.sqlMustMatch.map(pattern) }),
      },
    }),
    ...(c.expectWidgets && {
      expectWidgets: {
        ...(c.expectWidgets.sqlMustMatch && { sqlMustMatch: c.expectWidgets.sqlMustMatch.map(pattern) }),
        ...(c.expectWidgets.sqlMustNotMatch && { sqlMustNotMatch: c.expectWidgets.sqlMustNotMatch.map(pattern) }),
        ...(c.expectWidgets.custom && {
          custom: c.expectWidgets.custom.map((check) => ({
            ...(check.name !== undefined && { name: check.name }),
            code: check.test.toString(),
          })),
        }),
      },
    }),
    ...(c.expectWorkflow && {
      expectWorkflow: {
        ...(c.expectWorkflow.nameMatches && { nameMatches: pattern(c.expectWorkflow.nameMatches) }),
        ...(c.expectWorkflow.toolsMustInclude && { toolsMustInclude: c.expectWorkflow.toolsMustInclude }),
        ...(c.expectWorkflow.toolsMustNotInclude && { toolsMustNotInclude: c.expectWorkflow.toolsMustNotInclude }),
        ...(c.expectWorkflow.systemPromptMinWords !== undefined && { systemPromptMinWords: c.expectWorkflow.systemPromptMinWords }),
        ...(c.expectWorkflow.systemPromptMustMatch && { systemPromptMustMatch: c.expectWorkflow.systemPromptMustMatch.map(pattern) }),
      },
    }),
    ...(c.referenceSql && { referenceSql: serializeReferenceSql(c.referenceSql) }),
    ...(c.judgeRubric !== undefined && { judgeRubric: c.judgeRubric }),
    ...(c.weight !== undefined && { weight: c.weight }),
    ...(c.passThreshold !== undefined && { passThreshold: c.passThreshold }),
    editable: envDerived.length === 0,
    ...(envDerived.length > 0 && {
      notEditableReason: [...envFields].map(([field, names]) => `${field} comes from ${names.join(', ')} at run time`).join('; '),
      envDerived,
    }),
    hash: evalCaseHash(c),
  };
  return entry;
}

/** packs/<pack>/evals/catalog.json, absolute. `pack` is a pack name or path (resolvePackLocation). */
export function repoCatalogPath(pack: string, cwd = process.cwd()): string {
  return path.join(resolvePackLocation(pack, cwd).dir, CATALOG_FILE);
}

/** The pack's committed catalog, validated; null when the pack has none. Throws on an invalid file. */
export function readRepoCatalog(pack: string, cwd = process.cwd()): RepoCatalog | null {
  const file = repoCatalogPath(pack, cwd);
  if (!existsSync(file)) return null;
  const label = path.relative(cwd, file).split(path.sep).join('/');
  let json: unknown;
  try {
    json = JSON.parse(readFileSync(file, 'utf8'));
  } catch (err) {
    throw new Error(`${label} is not JSON (run npm run eval:catalog): ${(err as Error).message}`);
  }
  const parsed = RepoCatalogSchema.safeParse(json);
  if (!parsed.success) {
    const issues = parsed.error.issues.map((i) => `${i.path.join('.') || '(root)'}: ${i.message}`).join('; ');
    throw new Error(`${label} is invalid (run npm run eval:catalog): ${issues}`);
  }
  return parsed.data;
}
