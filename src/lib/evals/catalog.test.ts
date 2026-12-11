import { mkdirSync, mkdtempSync, rmSync, writeFileSync } from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { afterEach, describe, expect, it } from 'vitest';
import { envPlaceholder, evalCaseHash, readRepoCatalog, RepoCatalogEntrySchema, serializeEvalCase, type CatalogCaseInput } from './catalog';

const base: CatalogCaseInput = {
  id: 'count-tables',
  mode: 'analytics',
  prompt: 'How many tables are there?',
  expectTools: { mustCall: ['list_tables'], sqlMustMatch: [/COUNT/i] },
  referenceSql: { sql: 'SELECT 1 AS C', extract: (rows) => Number(rows[0]?.C), tolerance: 0.05 },
  passThreshold: 0.8,
};

describe('evalCaseHash', () => {
  it('is the same for the same case, and for a copy with its keys in another order', () => {
    const reordered = {
      passThreshold: 0.8,
      referenceSql: { tolerance: 0.05, extract: base.referenceSql!.extract, sql: 'SELECT 1 AS C' },
      expectTools: { sqlMustMatch: [/COUNT/i], mustCall: ['list_tables'] },
      prompt: base.prompt,
      mode: 'analytics',
      id: 'count-tables',
    };
    expect(evalCaseHash(base)).toBe(evalCaseHash(base));
    expect(evalCaseHash(reordered)).toBe(evalCaseHash(base));
    expect(evalCaseHash(base)).toMatch(/^[0-9a-f]{16}$/);
  });

  it('ignores fields set to undefined', () => {
    expect(evalCaseHash({ ...base, judgeRubric: undefined })).toBe(evalCaseHash(base));
  });

  it('changes with a pattern, its flags, or a function body', () => {
    const hash = evalCaseHash(base);
    expect(evalCaseHash({ ...base, expectTools: { ...base.expectTools, sqlMustMatch: [/COUNTS/i] } })).not.toBe(hash);
    expect(evalCaseHash({ ...base, expectTools: { ...base.expectTools, sqlMustMatch: [/COUNT/] } })).not.toBe(hash);
    const extract = (rows: Record<string, unknown>[]) => Number(rows[0]?.c);
    expect(evalCaseHash({ ...base, referenceSql: { ...base.referenceSql!, extract } })).not.toBe(hash);
  });

  it('changes with any field, harness-only ones included', () => {
    expect(evalCaseHash({ ...base, prompt: 'How many views are there?' })).not.toBe(evalCaseHash(base));
    expect(evalCaseHash({ ...base, routing: { expectedTables: ['a'] } })).not.toBe(evalCaseHash(base));
  });
});

describe('serializeEvalCase', () => {
  it('writes patterns as /re/flags and functions as their source', () => {
    const entry = serializeEvalCase(
      {
        ...base,
        expectedFacts: ['42', /forty[- ]two/i],
        expectKpis: [{ name: 'Tables', column: /^C$/i, referenceSql: { sql: 'SELECT 1', extract: (rows) => rows.length } }],
        expectWidgets: { sqlMustNotMatch: ['LIMIT'], custom: [{ name: 'is a KPI', test: (ws) => ws.length > 0 }] },
        expectWorkflow: { nameMatches: /helper/i, systemPromptMustMatch: [/chart/] },
      },
      { file: 'packs/x/evals/cases/a.eval.ts' },
    );
    expect(entry).toMatchObject({
      id: 'count-tables',
      mode: 'analytics',
      file: 'packs/x/evals/cases/a.eval.ts',
      expectedFacts: ['42', '/forty[- ]two/i'],
      expectTools: { mustCall: ['list_tables'], sqlMustMatch: ['/COUNT/i'] },
      referenceSql: { sql: 'SELECT 1 AS C', extract: 'code', tolerance: 0.05 },
      expectKpis: [{ name: 'Tables', column: '/^C$/i', referenceSql: { sql: 'SELECT 1', extract: 'code' } }],
      expectWidgets: { sqlMustNotMatch: ['LIMIT'], custom: [{ name: 'is a KPI' }] },
      expectWorkflow: { nameMatches: '/helper/i', systemPromptMustMatch: ['/chart/'] },
      passThreshold: 0.8,
      editable: true,
    });
    expect(entry.referenceSql?.extractCode).toContain('rows[0]?.C');
    expect(entry.expectWidgets?.custom?.[0].code).toContain('ws.length > 0');
    expect(entry.expectKpis?.[0].value).toBeUndefined();
  });

  it("writes a reference query's connection, and nothing for one without", () => {
    const entry = serializeEvalCase(
      { ...base, expectKpis: [{ name: 'ARR', column: 'ARR', referenceSql: { sql: 'SELECT 1', connection: 'sales' } }] },
      { file: 'packs/x/evals/cases/a.eval.ts' },
    );
    expect(entry.expectKpis?.[0].referenceSql).toEqual({ sql: 'SELECT 1', connection: 'sales' });
    expect(entry.referenceSql).not.toHaveProperty('connection');
    expect(RepoCatalogEntrySchema.parse(entry)).toEqual(entry);
  });

  it("carries the case's hash, and mirrorOf for a mode mirror", () => {
    const mirror = { ...base, id: 'count-tables@dashboard', mode: 'dashboard' as const };
    const entry = serializeEvalCase(mirror, { file: 'a.eval.ts', mirrorOf: 'count-tables' });
    expect(entry.hash).toBe(evalCaseHash(mirror));
    expect(entry.mirrorOf).toBe('count-tables');
    expect(entry).not.toHaveProperty('history');
  });

  it('marks a case with a field from the environment not editable, naming the variable', () => {
    const entry = serializeEvalCase({ ...base, prompt: envPlaceholder('EVAL_SCOPING_PARTIAL_PROMPT') }, { file: 'a.eval.ts' });
    expect(entry).toMatchObject({
      editable: false,
      envDerived: ['EVAL_SCOPING_PARTIAL_PROMPT'],
      notEditableReason: 'prompt comes from EVAL_SCOPING_PARTIAL_PROMPT at run time',
    });
  });
});

describe('readRepoCatalog', () => {
  let dir: string;
  afterEach(() => rmSync(dir, { recursive: true, force: true }));

  const write = (json: unknown) => {
    dir = mkdtempSync(path.join(os.tmpdir(), 'catalog-'));
    mkdirSync(path.join(dir, 'packs', 'x', 'evals'), { recursive: true });
    if (json !== undefined) writeFileSync(path.join(dir, 'packs', 'x', 'evals', 'catalog.json'), JSON.stringify(json));
  };

  it('is null for a pack without a catalog', () => {
    write(undefined);
    expect(readRepoCatalog('x', dir)).toBeNull();
  });

  it('reads and validates the catalog', () => {
    const entry = serializeEvalCase(base, { file: 'a.eval.ts' });
    write({ pack: 'x', generatedBy: 'npm run eval:catalog', cases: [entry], otherSuites: [] });
    expect(readRepoCatalog('x', dir)?.cases).toEqual([entry]);
  });

  it('throws on an invalid catalog', () => {
    write({ pack: 'x', generatedBy: 'npm run eval:catalog', cases: [{ id: 'a' }], otherSuites: [] });
    expect(() => readRepoCatalog('x', dir)).toThrow(/^packs\/x\/evals\/catalog\.json is invalid \(run npm run eval:catalog\): cases\.0\./);
  });

  it('names the file when it is not JSON', () => {
    write(undefined);
    writeFileSync(path.join(dir, 'packs', 'x', 'evals', 'catalog.json'), '{');
    expect(() => readRepoCatalog('x', dir)).toThrow('packs/x/evals/catalog.json is not JSON');
  });
});
