import { describe, expect, it } from 'vitest';
import { caseFromEntry } from './__fixtures__/catalog-case';
import { exampleCatalog, exampleEntry } from './__fixtures__/example-catalog';
import { evalCaseHash, readRepoCatalog, serializeEvalCase, type RepoCatalogEntry } from './catalog';
import { applyOverridePatch, OVERRIDE_FIELDS, OverridePatchSchema, repoPatchForm, validateOverridePatch, type OverridePatch } from './override-schema';

// acme: the committed catalog of packs/acme. example: a neutral catalog with the shapes acme has none of
// (code KPIs and reference SQL, history, a case that is not editable).
const catalogs = { example: exampleCatalog, acme: readRepoCatalog('acme')! };
const entry = (pack: keyof typeof catalogs, id: string): RepoCatalogEntry => {
  if (pack === 'example') return exampleEntry(id);
  const found = catalogs[pack].cases.find((c) => c.id === id);
  if (!found) throw new Error(`no case ${id} in ${pack}`);
  return found;
};

const parse = (patch: unknown): OverridePatch => OverridePatchSchema.parse(patch);
const issues = (patch: unknown) => {
  const r = OverridePatchSchema.safeParse(patch);
  return r.success ? [] : r.error.issues.map((i) => `${i.path.join('.')}: ${i.message}`);
};

describe('OverridePatchSchema', () => {
  it('takes every field in EvalCase terms, KPI tolerances defaulting as evals.yaml does', () => {
    const patch = parse({
      prompt: '  What was ARR last month?  ',
      history: [{ role: 'user', content: 'hi' }, { role: 'assistant', content: 'hello' }],
      expectedFacts: ['42', '/forty[- ]two/i'],
      expectKpis: [
        { name: 'ARR', column: 'ARR', value: 1200, unit: 'USD' },
        { name: 'Share', column: '/^share$/i', referenceSql: { sql: 'SELECT 0.4 AS share' }, tolerance: 0.05, ratio: true },
      ],
      expectTools: { mustCall: ['query_snowflake'], mustNotCall: ['list_tables'], before: [['describe_table', 'query_snowflake']], sqlMustMatch: ['/arr/i', 'FROM\\s+fct'] },
      judgeRubric: 'States the figure.',
      weight: 2,
      passThreshold: 0.8,
    });
    expect(patch.prompt).toBe('What was ARR last month?');
    expect(patch.expectKpis?.[0].tolerance).toBe(0.01);
    expect(patch.expectKpis?.[1]).toEqual({ name: 'Share', column: '/^share$/i', referenceSql: { sql: 'SELECT 0.4 AS share' }, tolerance: 0.05, ratio: true });
  });

  it("refuses patterns that don't compile or use flags other than i, m, s, u", () => {
    expect(issues({ expectedFacts: ['/a(/i'] })).toEqual([expect.stringMatching(/^expectedFacts\.0: Invalid regex/)]);
    expect(issues({ expectedFacts: ['/a/g'] })).toEqual(['expectedFacts.0: Unsupported regex flags "g": use i, m, s or u']);
    expect(issues({ expectKpis: [{ name: 'x', column: '/x/y', value: 1 }] })).toEqual(['expectKpis.0.column: Unsupported regex flags "y": use i, m, s or u']);
    expect(issues({ expectTools: { sqlMustMatch: ['(unclosed'] } })).toEqual([expect.stringMatching(/^expectTools\.sqlMustMatch\.0: Invalid regex/)]);
  });

  it('refuses KPI SQL that is not a single read-only SELECT or WITH, and a KPI without exactly one expected value', () => {
    for (const sql of ['DELETE FROM t', 'SELECT 1; SELECT 2', 'SHOW TABLES']) {
      expect(issues({ expectKpis: [{ name: 'x', column: 'x', referenceSql: { sql } }] })).toEqual(['expectKpis.0.referenceSql.sql: Must be a single read-only query (SELECT or WITH)']);
    }
    expect(issues({ expectKpis: [{ name: 'x', column: 'x', value: 1, referenceSql: { sql: 'SELECT 1' } }] })).toEqual(['expectKpis.0: Needs exactly one of value and referenceSql']);
    expect(issues({ expectKpis: [{ name: 'x', column: 'x' }] })).toEqual(['expectKpis.0: Needs exactly one of value and referenceSql']);
  });

  it("keeps evals.yaml's limits and tool rules, and refuses unknown fields", () => {
    expect(issues({ prompt: 'x'.repeat(4001) })).toEqual(['prompt: At most 4,000 characters']);
    expect(issues({ prompt: '   ' })).toEqual(['prompt: Must not be empty']);
    expect(issues({ expectedFacts: Array(21).fill('a') })).toEqual(['expectedFacts: At most 20 entries']);
    expect(issues({ expectKpis: Array(11).fill({ name: 'x', column: 'x', value: 1 }) })).toEqual(['expectKpis: At most 10 entries']);
    expect(issues({ history: [{ role: 'system', content: 'x' }] })).toEqual([expect.stringMatching(/^history\.0\.role: /)]);
    expect(issues({ expectTools: { mustCall: ['a'], mustNotCall: ['a'] } })).toEqual(['expectTools.mustCall.0: "a" is in mustNotCall too']);
    expect(issues({ expectTools: { before: [['a b', 'c']] } })).toEqual(['expectTools.before.0.0: Must be a tool name, e.g. run_sql']);
    expect(issues({ weight: 0, passThreshold: 1.5 })).toHaveLength(2);
    expect(issues({ expectWidgets: {} })).toEqual([': Unrecognized key: "expectWidgets"']);
    expect(issues({ id: 'x' })).toEqual([': Unrecognized key: "id"']);
  });
});

describe('applyOverridePatch, on the catalogs', () => {
  const editable = Object.values(catalogs).flatMap((c) => c.cases.filter((e) => e.editable && e.mirrorOf === undefined));

  it('has cases to try in both packs', () => {
    expect(editable.filter((e) => e.file.startsWith('packs/example/')).length).toBeGreaterThan(5);
    expect(editable.filter((e) => e.file.startsWith('packs/acme/')).length).toBeGreaterThan(5);
  });

  it("is lossless: each editable field of every case, patched with the repo's own value, runs and hashes as the repo case", () => {
    let tried = 0;
    const refused: string[] = [];
    for (const e of editable) {
      const original = caseFromEntry(e);
      // The rebuilt case is the catalog's case: same entry, same hash.
      expect(serializeEvalCase(original, { file: e.file }), e.id).toEqual(e);
      const { values, locked } = repoPatchForm(e);
      for (const field of OVERRIDE_FIELDS) {
        if (!(field in e) || locked[field]) continue;
        const parsed = OverridePatchSchema.safeParse({ [field]: values[field] });
        if (!parsed.success) {
          refused.push(`${e.id}.${field}: ${parsed.error.issues[0].message}`);
          continue;
        }
        const patch = parsed.data;
        const applied = applyOverridePatch(original, patch);
        expect(evalCaseHash(applied), `${e.id}.${field}`).toBe(e.hash);
        tried++;
      }
    }
    expect(tried).toBeGreaterThan(150);
    // Repo values past evals.yaml's limits: an edit of the field must shorten them.
    expect(refused).toEqual([
      'acme-top-lane-this-year.expectedFacts: At most 500 characters',
      'acme-worst-mode-on-time-last-month.expectedFacts: At most 500 characters',
    ]);
  });

  it('replaces whole fields, turning patterns into RegExps and KPI tolerances into the harness shape', () => {
    const e = entry('acme', Object.values(catalogs.acme.cases).find((c) => c.expectKpis?.some((k) => k.unit) && !c.mirrorOf)!.id);
    const original = caseFromEntry(e);
    const applied = applyOverridePatch(
      original,
      parse({
        expectedFacts: ['24.4', '/twenty[- ]four/i'],
        expectKpis: [
          { name: 'Revenue', column: 'net revenue', value: 24.4, tolerance: 0.02, unit: 'USD' },
          { name: 'Orders', column: '/^orders?$/i', referenceSql: { sql: 'WITH o AS (SELECT 1 AS n) SELECT n FROM o' } },
        ],
        expectTools: { mustCall: ['query_snowflake'], sqlMustMatch: ['/sum\\(/i', 'GROUP BY'] },
        passThreshold: 0.9,
      }),
    );
    expect(applied.expectedFacts).toEqual(['24.4', /twenty[- ]four/i]);
    expect(applied.expectKpis).toEqual([
      { name: 'Revenue', column: /^net revenue$/i, value: 24.4, tolerance: { rel: 0.02 }, unit: 'USD' },
      { name: 'Orders', column: /^orders?$/i, referenceSql: { sql: 'WITH o AS (SELECT 1 AS n) SELECT n FROM o' }, tolerance: { rel: 0.01 } },
    ]);
    // Replaced whole: mustNotCall / before from the repo are gone.
    expect(applied.expectTools).toEqual({ mustCall: ['query_snowflake'], sqlMustMatch: [/sum\(/i, /GROUP BY/] });
    expect(applied.passThreshold).toBe(0.9);
    // Untouched fields are the case's own, and the case itself isn't changed.
    expect(applied.prompt).toBe(original.prompt);
    expect(applied.judgeRubric).toBe(original.judgeRubric);
    expect(applied.expectWidgets).toBe(original.expectWidgets);
    expect(original).toEqual(caseFromEntry(e));
    expect(evalCaseHash(applied)).not.toBe(e.hash);
  });

  it('keeps fields written as code as they are (a code KPI, custom widget checks, reference SQL)', () => {
    const e = entry('example', 'dashboard-current-arr-kpi');
    const original = caseFromEntry(e);
    const applied = applyOverridePatch(original, parse({ prompt: 'Add a KPI of current ARR.', judgeRubric: 'Shows ARR.' }));
    expect(applied).toMatchObject({ prompt: 'Add a KPI of current ARR.', judgeRubric: 'Shows ARR.' });
    expect(applied.expectKpis).toBe(original.expectKpis);
    expect(String(applied.expectKpis?.[0].referenceSql?.extract)).toBe(e.expectKpis?.[0].referenceSql?.extractCode);
    expect(applied.expectWidgets).toBe(original.expectWidgets);
  });

  it("keeps a KPI's reference connection through the editor's values and an edit, so the harness still skips it instead of running it on its warehouse", () => {
    const e = entry('acme', catalogs.acme.cases.find((c) => c.expectKpis?.length && !c.mirrorOf && !repoPatchForm(c).locked.expectKpis)!.id);
    const base = caseFromEntry(e);
    const [first, ...rest] = base.expectKpis!;
    const { value: _value, ...kpi } = first as typeof first & { value?: number };
    const named = serializeEvalCase({ ...base, expectKpis: [{ ...kpi, referenceSql: { sql: 'SELECT 1 AS n', connection: 'sales' } }, ...rest] }, { file: e.file });
    const { values } = repoPatchForm(named);
    expect((values.expectKpis as OverridePatch['expectKpis'])![0].referenceSql).toEqual({ sql: 'SELECT 1 AS n', connection: 'sales' });
    // The repo's own value: lossless, same hash.
    const same = parse({ expectKpis: values.expectKpis });
    expect(evalCaseHash(applyOverridePatch(caseFromEntry(named), same))).toBe(named.hash);
    // A tolerance edit keeps the connection.
    const edited = applyOverridePatch(caseFromEntry(named), { expectKpis: same.expectKpis!.map((k, i) => (i === 0 ? { ...k, tolerance: 0.2 } : k)) });
    expect(edited.expectKpis![0]).toMatchObject({ referenceSql: { sql: 'SELECT 1 AS n', connection: 'sales' }, tolerance: { rel: 0.2 } });
    expect(issues({ expectKpis: [{ name: 'x', column: 'x', referenceSql: { sql: 'SELECT 1', connection: 'not an id' } }] })).toEqual(['expectKpis.0.referenceSql.connection: Must be a connection id, e.g. warehouse']);
  });

  it('replaces history and the rubric, and an empty list clears a field', () => {
    const e = entry('example', 'scoping-confirmed-filing');
    const applied = applyOverridePatch(caseFromEntry(e), parse({ history: [{ role: 'user', content: 'Only filings, please.' }], expectedFacts: [] }));
    expect(applied.history).toEqual([{ role: 'user', content: 'Only filings, please.' }]);
    expect(applied.expectedFacts).toEqual([]);
    expect(applied.judgeRubric).toBe(e.judgeRubric);
  });
});

describe('repoPatchForm', () => {
  it("is the entry's fields in patch form, the defaults filled in", () => {
    const { values, locked } = repoPatchForm(entry('example', 'analytics-list-tables'));
    expect(values).toEqual({ prompt: 'What tables are available in the data warehouse? Just list them.', expectTools: { mustCall: ['list_tables'] }, weight: 1, passThreshold: 0.9 });
    expect(locked).toEqual({});
  });

  it('locks what the repo writes as code, and absolute KPI tolerances, naming the file', () => {
    expect(repoPatchForm(entry('example', 'dashboard-current-arr-kpi')).locked).toMatchObject({
      expectKpis: 'expectKpis is written as code in packs/example/evals/cases/dashboard.eval.ts; edit it in the repo',
    });
    expect(repoPatchForm(entry('example', 'analytics-table-count-ground-truth')).locked).toEqual({
      referenceSql: 'referenceSql is written as code in packs/example/evals/cases/analytics.eval.ts; edit it in the repo',
    });
    const custom = catalogs.acme.cases.find((c) => c.expectWidgets?.custom && !c.mirrorOf)!;
    expect(repoPatchForm(custom).locked.expectWidgets).toBe(`expectWidgets is written as code in ${custom.file}; edit it in the repo`);
    const abs = catalogs.acme.cases.find((c) => c.expectKpis?.some((k) => k.tolerance?.abs !== undefined))!;
    expect(repoPatchForm(abs).locked.expectKpis).toMatch(/^expectKpis uses an absolute tolerance in packs\/acme\/evals\/cases\/.+\.eval\.ts, which an override can't hold; edit it in the repo$/);
  });
});

describe('validateOverridePatch', () => {
  it('passes a valid patch, parsed', () => {
    expect(validateOverridePatch(entry('example', 'analytics-list-tables'), { passThreshold: 0.8, prompt: ' List the tables. ' })).toEqual({
      ok: true,
      patch: { passThreshold: 0.8, prompt: 'List the tables.' },
    });
  });

  it('refuses a field the repo writes as code, naming the field and file', () => {
    const r = validateOverridePatch(entry('example', 'dashboard-current-arr-kpi'), { expectKpis: [{ name: 'ARR', column: 'ARR', value: 1 }] });
    expect(r).toEqual({ ok: false, error: 'expectKpis is written as code in packs/example/evals/cases/dashboard.eval.ts; edit it in the repo.' });
    const custom = catalogs.acme.cases.find((c) => c.expectWidgets?.custom && !c.mirrorOf)!;
    expect(validateOverridePatch(custom, { expectWidgets: {} })).toMatchObject({ ok: false, error: expect.stringMatching(/^expectWidgets is written as code in /) });
  });

  it('refuses a case that is not editable, with its reason', () => {
    expect(validateOverridePatch(entry('example', 'scoping-partial-coverage'), { passThreshold: 0.5 })).toEqual({
      ok: false,
      error: "scoping-partial-coverage can't be edited here: prompt comes from EVAL_SCOPING_PARTIAL_PROMPT at run time.",
    });
  });

  it("refuses a dashboard mirror, naming the chat case whose override applies to it", () => {
    expect(validateOverridePatch(entry('example', 'analytics-list-tables@dashboard'), { passThreshold: 0.5 })).toEqual({
      ok: false,
      error: 'analytics-list-tables@dashboard is the dashboard mirror of analytics-list-tables: edit analytics-list-tables, whose override applies to its mirrors too.',
    });
  });

  it('returns the field issues, and refuses a patch that leaves the case checking nothing', () => {
    expect(validateOverridePatch(entry('example', 'analytics-list-tables'), { expectedFacts: ['/x/g'] })).toEqual({
      ok: false,
      error: 'Invalid override',
      issues: [{ path: 'expectedFacts.0', message: 'Unsupported regex flags "g": use i, m, s or u' }],
    });
    expect(validateOverridePatch(entry('example', 'analytics-list-tables'), { expectTools: {} })).toEqual({
      ok: false,
      error: 'The case would check nothing: keep at least one of expectedFacts, expectKpis, expectTools or judgeRubric.',
    });
    expect(validateOverridePatch(entry('example', 'analytics-list-tables'), { expectTools: {}, judgeRubric: 'Lists them.' }).ok).toBe(true);
  });
});
