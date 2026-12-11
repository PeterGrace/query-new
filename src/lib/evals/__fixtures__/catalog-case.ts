import type { CatalogCaseInput, RepoCatalogEntry } from '../catalog';
import { parseRegexLiteral } from '../matchers';

const pattern = (s: string): RegExp | string => {
  const literal = parseRegexLiteral(s);
  return literal ? new RegExp(literal.source, literal.flags) : s;
};

/** A function from its source text, so it serializes (and hashes) as the catalog's. */
const fromSource = <F>(source: string): F => new Function(`return (${source});`)() as F;

/** A catalog entry back as the case the harness runs: patterns as RegExps, functions from their source. Same entry, same hash. */
export function caseFromEntry(e: RepoCatalogEntry): CatalogCaseInput {
  return {
    id: e.id,
    mode: e.mode,
    prompt: e.prompt,
    ...(e.history && { history: e.history }),
    ...(e.expectedFacts && { expectedFacts: e.expectedFacts.map(pattern) }),
    ...(e.expectKpis && {
      expectKpis: e.expectKpis.map((k) => {
        const base = { name: k.name, column: pattern(k.column), ...(k.tolerance && { tolerance: k.tolerance }), ...(k.unit !== undefined && { unit: k.unit }), ...(k.ratio && { ratio: k.ratio }) };
        return k.referenceSql ? { ...base, referenceSql: { sql: k.referenceSql.sql, ...(k.referenceSql.extractCode && { extract: fromSource<(rows: Record<string, unknown>[]) => number>(k.referenceSql.extractCode) }), ...(k.referenceSql.connection !== undefined && { connection: k.referenceSql.connection }) } } : { ...base, value: k.value! };
      }),
    }),
    ...(e.expectTools && { expectTools: { ...e.expectTools, ...(e.expectTools.sqlMustMatch && { sqlMustMatch: e.expectTools.sqlMustMatch.map(pattern) }) } }),
    ...(e.expectWidgets && {
      expectWidgets: {
        ...(e.expectWidgets.sqlMustMatch && { sqlMustMatch: e.expectWidgets.sqlMustMatch.map(pattern) }),
        ...(e.expectWidgets.sqlMustNotMatch && { sqlMustNotMatch: e.expectWidgets.sqlMustNotMatch.map(pattern) }),
        ...(e.expectWidgets.custom && { custom: e.expectWidgets.custom.map((c) => ({ ...(c.name !== undefined && { name: c.name }), test: fromSource<() => boolean>(c.code) })) as { name: string; test: () => boolean }[] }),
      },
    }),
    ...(e.expectWorkflow && {
      expectWorkflow: {
        ...(e.expectWorkflow.nameMatches && { nameMatches: pattern(e.expectWorkflow.nameMatches) as RegExp }),
        ...(e.expectWorkflow.toolsMustInclude && { toolsMustInclude: e.expectWorkflow.toolsMustInclude }),
        ...(e.expectWorkflow.toolsMustNotInclude && { toolsMustNotInclude: e.expectWorkflow.toolsMustNotInclude }),
        ...(e.expectWorkflow.systemPromptMinWords !== undefined && { systemPromptMinWords: e.expectWorkflow.systemPromptMinWords }),
        ...(e.expectWorkflow.systemPromptMustMatch && { systemPromptMustMatch: e.expectWorkflow.systemPromptMustMatch.map(pattern) as RegExp[] }),
      },
    }),
    ...(e.referenceSql && { referenceSql: { sql: e.referenceSql.sql, extract: fromSource(e.referenceSql.extractCode!), ...(e.referenceSql.tolerance !== undefined && { tolerance: e.referenceSql.tolerance }) } }),
    ...(e.judgeRubric !== undefined && { judgeRubric: e.judgeRubric }),
    ...(e.weight !== undefined && { weight: e.weight }),
    ...(e.passThreshold !== undefined && { passThreshold: e.passThreshold }),
  };
}
