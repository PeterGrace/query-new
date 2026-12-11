import { describe, expect, it } from 'vitest';
import { caseFromEntry } from './__fixtures__/catalog-case';
import { exampleEntry } from './__fixtures__/example-catalog';
import { readRepoCatalog, serializeEvalCase } from './catalog';
import { applyOverridePatch, OverridePatchSchema, repoPatchForm, type OverridePatch } from './override-schema';
import { overrideState, patchInRepo, patchToCode } from './override-state';

const acme = readRepoCatalog('acme')!;
const listTables = exampleEntry('analytics-list-tables');
const parse = (patch: unknown): OverridePatch => OverridePatchSchema.parse(patch);

describe('overrideState', () => {
  const edit = parse({ passThreshold: 0.5 });
  const at = (baseHash: string, patch: OverridePatch, disabled = false) => ({ baseHash, patch, disabled });

  it('is active while the hash is current and the patch changes something', () => {
    expect(overrideState(at(listTables.hash, edit), listTables)).toBe('active');
  });

  it('is off when disabled with the hash current', () => {
    expect(overrideState(at(listTables.hash, edit, true), listTables)).toBe('off');
    // Disabling with no edits, or with edits the repo already has, is still off.
    expect(overrideState(at(listTables.hash, {}, true), listTables)).toBe('off');
    expect(overrideState(at(listTables.hash, parse({ passThreshold: 0.9 }), true), listTables)).toBe('off');
  });

  it('is stale once the repo changed the case, disabled or not: the repo version runs', () => {
    expect(overrideState(at('0000000000000000', edit), listTables)).toBe('stale');
    expect(overrideState(at('0000000000000000', edit, true), listTables)).toBe('stale');
  });

  it("is in_repo when every patched field equals the repo's, whatever the hash", () => {
    const same = parse({ passThreshold: 0.9, expectTools: { mustCall: ['list_tables'] } });
    expect(overrideState(at(listTables.hash, same), listTables)).toBe('in_repo');
    // The usual way there: the edit was copied into the case file, which changed its hash.
    expect(overrideState(at('0000000000000000', same), listTables)).toBe('in_repo');
    // Nothing patched changes nothing.
    expect(overrideState(at(listTables.hash, {}), listTables)).toBe('in_repo');
  });

  it('is orphaned when the case is gone from the catalog, before anything else', () => {
    expect(overrideState(at(listTables.hash, edit), undefined)).toBe('orphaned');
    expect(overrideState(at(listTables.hash, {}, true), undefined)).toBe('orphaned');
  });
});

describe('patchInRepo', () => {
  it("compares through the field rules and the repo's defaults", () => {
    // Trimmed like a saved prompt; weight 1 is the default the repo case runs with.
    expect(patchInRepo(listTables, parse({ prompt: `  ${listTables.prompt}\n`, weight: 1 }))).toBe(true);
    expect(patchInRepo(listTables, parse({ prompt: 'Something else' }))).toBe(false);
    // Replace-whole-field: a list with one more entry is a change.
    expect(patchInRepo(listTables, parse({ expectTools: { mustCall: ['list_tables', 'describe_table'] } }))).toBe(false);
    expect(patchInRepo(listTables, parse({ expectTools: { mustCall: ['list_tables'], mustNotCall: ['query_snowflake'] } }))).toBe(false);
  });

  it("matches a real case's own KPIs, facts and tools, read as the editor would load them", () => {
    const kpiCase = acme.cases.find((c) => c.expectKpis?.length && c.expectedFacts?.length && !c.mirrorOf && !repoPatchForm(c).locked.expectKpis)!;
    const { values } = repoPatchForm(kpiCase);
    const patch = parse({ expectKpis: values.expectKpis, expectedFacts: values.expectedFacts, expectTools: values.expectTools });
    expect(patchInRepo(kpiCase, patch)).toBe(true);
    expect(patchInRepo(kpiCase, { ...patch, expectKpis: patch.expectKpis!.map((k, i) => (i === 0 ? { ...k, tolerance: k.tolerance + 0.01 } : k)) })).toBe(false);
  });
});

describe('patchToCode', () => {
  const patch = parse({
    prompt: "What's ARR?",
    history: [{ role: 'user', content: 'Use the finance mart.' }],
    expectedFacts: ['ARR', '/\\$\\d+(\\.\\d+)?M/i'],
    expectKpis: [
      { name: 'ARR', column: 'arr_usd', value: 12.5, unit: 'USD' },
      { name: 'Share', column: '/^share$/i', referenceSql: { sql: "SELECT 0.4 AS share WHERE x = 'a/b'" }, tolerance: 0.05, ratio: true },
      { name: 'Orders', column: 'orders', referenceSql: { sql: 'SELECT 7 AS orders', connection: 'sales' } },
    ],
    expectTools: { mustCall: ['query_snowflake'], before: [['describe_table', 'query_snowflake']], sqlMustMatch: ['FROM\\s+fct_arr', '/a\\/b/i'] },
    judgeRubric: 'States ARR.\nGives the date it is as of, and `why`: ${not a template}.',
    weight: 2,
    passThreshold: 0.8,
  });

  it('writes the patched fields as the case object would, in its usual order', () => {
    expect(patchToCode(listTables, patch)).toBe(
      [
        "// packs/example/evals/cases/analytics.eval.ts: in the case with id 'analytics-list-tables', replace these fields.",
        "prompt: 'What\\'s ARR?',",
        'history: [',
        "  { role: 'user', content: 'Use the finance mart.' },",
        '],',
        "expectedFacts: ['ARR', /\\$\\d+(\\.\\d+)?M/i],",
        'expectKpis: [',
        "  { name: 'ARR', column: /^arr_usd$/i, value: 12.5, tolerance: { rel: 0.01 }, unit: 'USD' },",
        "  { name: 'Share', column: /^share$/i, referenceSql: { sql: 'SELECT 0.4 AS share WHERE x = \\'a/b\\'' }, tolerance: { rel: 0.05 }, ratio: true },",
        "  { name: 'Orders', column: /^orders$/i, referenceSql: { sql: 'SELECT 7 AS orders', connection: 'sales' }, tolerance: { rel: 0.01 } },",
        '],',
        "expectTools: { mustCall: ['query_snowflake'], before: [['describe_table', 'query_snowflake']], sqlMustMatch: [/FROM\\s+fct_arr/, /a\\/b/i] },",
        'judgeRubric: `States ARR.\nGives the date it is as of, and \\`why\\`: \\${not a template}.`,',
        'weight: 2,',
        'passThreshold: 0.8,',
        '',
      ].join('\n'),
    );
  });

  it('is code that, pasted into the case, runs as the override does', () => {
    const e = exampleEntry('analytics-no-needless-query');
    const pasted = new Function(`return {\n${patchToCode(e, patch)}};`)() as Record<string, unknown>;
    const fromCode = { ...caseFromEntry(e), ...pasted };
    const applied = applyOverridePatch(caseFromEntry(e), patch);
    expect(serializeEvalCase(fromCode, { file: e.file })).toEqual(serializeEvalCase(applied, { file: e.file }));
  });

  it('writes only the fields the patch holds, empty lists as []', () => {
    expect(patchToCode(listTables, parse({ expectedFacts: [], expectKpis: [], expectTools: {} }))).toBe(
      [
        "// packs/example/evals/cases/analytics.eval.ts: in the case with id 'analytics-list-tables', replace these fields.",
        'expectedFacts: [],',
        'expectKpis: [],',
        'expectTools: {},',
        '',
      ].join('\n'),
    );
  });
});
