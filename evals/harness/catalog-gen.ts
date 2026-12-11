import { execFile } from 'node:child_process';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { promisify } from 'node:util';
import {
  envPlaceholder,
  repoCatalogPath,
  RepoCatalogEntrySchema,
  RepoCatalogSchema,
  type OtherSuite,
  type RepoCatalog,
  type RepoCatalogEntry,
} from '../../src/lib/evals/catalog';
import { packsRoot, resolvePackLocation } from '../../src/lib/org-config/pack';

/**
 * Write a pack's case catalog, packs/<pack>/evals/catalog.json (src/lib/evals/catalog.ts):
 *
 *   npm run eval:catalog                # every pack with eval cases
 *   npm run eval:catalog -- acme        # one pack
 *
 * Runs the pack's case files under vitest.eval.config.ts in collect mode
 * (collect.ts): runAndGrade records each case and runs nothing, so no
 * database, warehouse or LLM is needed. Every mode mirror is collected
 * (EVAL_MODES=analytics,dashboard). Files with their own runner are listed in
 * otherSuites by count. The output is a function of the repo alone:
 * catalog-fresh.test.ts regenerates it and fails when the committed file differs.
 */

const execFileAsync = promisify(execFile);

/** Env-supplied prompts (scoping.eval.ts): collected as envPlaceholder values, so those cases aren't editable. */
const ENV_PROMPT = /\bEVAL_SCOPING_[A-Z0-9_]*_PROMPT\b/g;

/** Env the case files read that no catalog may depend on: whatever the caller has set is dropped. */
const DROPPED_ENV = /^(EVAL_|ROUTING_|REVIEW_EVAL_|ROUTE_PROMPT_|ANSWER_SURFACE_|ORG_CONFIG_PACK$|VITEST)/;

interface OtherSuiteSpec {
  runner: string;
  /** Cases in the suite, counted from the pack's files. */
  count: (evalsDir: string, source: string) => number;
  note: (evalsDir: string) => string;
}

const readFixture = (evalsDir: string, name: string) => JSON.parse(fs.readFileSync(path.join(evalsDir, 'fixtures', name), 'utf8'));

/** Case files (by name) that don't hand their cases to runAndGrade one by one. */
const OTHER_SUITES: Record<string, OtherSuiteSpec> = {
  'review-analysis.eval.ts': {
    runner: 'executeReviewAnalysis',
    // The CASES array literal: one `id:` per case.
    count: (_dir, source) => (source.match(/^const CASES\b[^]*?^\];/m)?.[0].match(/^\s+id: '/gm) ?? []).length,
    note: () => 'Scripted runs checked by the pre-answer review (one side call per case, repeated REVIEW_EVAL_REPS times).',
  },
  'route-prompt.eval.ts': {
    runner: 'classifyPrompt',
    count: (dir) => readFixture(dir, 'route-prompt.json').cases.length,
    note: () => 'Held-out prompts in fixtures/route-prompt.json for the chat/dashboard route classifier, graded on accuracy and recall.',
  },
  'story-blocks.eval.ts': {
    runner: 'runAgentCaseWithRetry (story blocks off vs on)',
    // The cases array literal: one `id:` per question, each run twice.
    count: (_dir, source) => (source.match(/^const cases\b[^]*?^\];/m)?.[0].match(/^\s+id: '/gm) ?? []).length,
    note: () => 'Each question runs with the "Visual story" setting off, then on; opt-in with EVAL_STORY_BLOCKS=1.',
  },
  'table-routing.eval.ts': {
    // It calls runAndGrade, but its cases are fixture rows, not code: edited in the fixture, not here.
    runner: 'runAndGrade (table-routing benchmark)',
    count: (dir) => readFixture(dir, 'table-routing.json').evals.length,
    note: (dir) => {
      const marts = (readFixture(dir, 'table-routing.json').evals as { layer: string }[]).filter((e) => e.layer === 'marts').length;
      return `Prompts in fixtures/table-routing.json; the ${marts} marts-layer prompts run by default (ROUTING_* filters, ROUTING_MODES mirrors).`;
    },
  },
};

const repoRelative = (cwd: string, file: string) => path.relative(cwd, file).split(path.sep).join('/');

/** Sorted by file, each chat case followed by its dashboard mirror. */
function compareEntries(a: RepoCatalogEntry, b: RepoCatalogEntry): number {
  const key = (e: RepoCatalogEntry) => [e.file, e.mirrorOf ?? e.id, e.mirrorOf === undefined ? '0' : '1', e.id];
  const [ka, kb] = [key(a), key(b)];
  for (let i = 0; i < ka.length; i++) if (ka[i] !== kb[i]) return ka[i] < kb[i] ? -1 : 1;
  return 0;
}

/** The pack's catalog, built from its case files as they are on disk. */
export async function generateCatalog(pack: string, cwd = process.cwd()): Promise<RepoCatalog> {
  const evalsDir = path.join(resolvePackLocation(pack, cwd).dir, 'evals');
  const casesDir = path.join(evalsDir, 'cases');
  const files = fs.readdirSync(casesDir).filter((f) => f.endsWith('.eval.ts')).sort();
  const collected = files.filter((f) => !OTHER_SUITES[f]);
  const otherSuites: OtherSuite[] = files
    .filter((f) => OTHER_SUITES[f])
    .map((f) => {
      const spec = OTHER_SUITES[f];
      const source = fs.readFileSync(path.join(casesDir, f), 'utf8');
      return { file: repoRelative(cwd, path.join(casesDir, f)), runner: spec.runner, caseCount: spec.count(evalsDir, source), note: spec.note(evalsDir) };
    });

  const sources = collected.map((f) => fs.readFileSync(path.join(casesDir, f), 'utf8')).join('\n');
  const envPrompts = [...new Set(sources.match(ENV_PROMPT) ?? [])];
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), `eval-catalog-${pack}-`));
  try {
    const env = Object.fromEntries(Object.entries(process.env).filter(([k]) => !DROPPED_ENV.test(k))) as NodeJS.ProcessEnv;
    Object.assign(env, {
      EVAL_COLLECT: '1',
      EVAL_COLLECT_DIR: dir,
      EVAL_PACK: pack,
      EVAL_MODES: 'analytics,dashboard',
      // Enables the scoping cases gated on an answer-surface catalog; no case reads the value.
      ANSWER_SURFACE_DATABASE: envPlaceholder('ANSWER_SURFACE_DATABASE'),
      ANSWER_SURFACE_SCHEMAS: envPlaceholder('ANSWER_SURFACE_SCHEMAS'),
      ...Object.fromEntries(envPrompts.map((name) => [name, envPlaceholder(name)])),
    });
    if (collected.length > 0) {
      const vitest = path.join(cwd, 'node_modules', 'vitest', 'vitest.mjs');
      const args = [vitest, 'run', '--config', 'vitest.eval.config.ts', ...collected.map((f) => repoRelative(cwd, path.join(casesDir, f)))];
      try {
        await execFileAsync(process.execPath, args, { cwd, env, maxBuffer: 64 * 1024 * 1024 });
      } catch (err) {
        const { stdout = '', stderr = '' } = err as { stdout?: string; stderr?: string };
        throw new Error(`[eval:catalog] the collect pass for ${pack} failed:\n${`${stdout}\n${stderr}`.slice(-8000)}`);
      }
    }
    const cases = fs
      .readdirSync(dir)
      .map((f) => RepoCatalogEntrySchema.parse(JSON.parse(fs.readFileSync(path.join(dir, f), 'utf8'))))
      .sort(compareEntries);
    for (const f of collected) {
      const file = repoRelative(cwd, path.join(casesDir, f));
      if (!cases.some((c) => c.file === file)) {
        throw new Error(`[eval:catalog] ${file} recorded no cases: if it doesn't run its cases through runAndGrade, add it to OTHER_SUITES in evals/harness/catalog-gen.ts`);
      }
    }
    return RepoCatalogSchema.parse({ pack, generatedBy: 'npm run eval:catalog', cases, otherSuites });
  } finally {
    fs.rmSync(dir, { recursive: true, force: true });
  }
}

/** The catalog file's exact contents. */
export function catalogJson(catalog: RepoCatalog): string {
  return `${JSON.stringify(catalog, null, 2)}\n`;
}

/** Packs with eval case files, by name. */
export function packsWithEvals(cwd = process.cwd()): string[] {
  const packs = packsRoot(process.env, cwd);
  return fs
    .readdirSync(packs)
    .filter((name) => {
      const cases = path.join(packs, name, 'evals', 'cases');
      return fs.existsSync(cases) && fs.readdirSync(cases).some((f) => f.endsWith('.eval.ts'));
    })
    .sort();
}

async function main(argv: string[]): Promise<void> {
  const packs = argv.length > 0 ? argv : packsWithEvals();
  try {
    for (const pack of packs) {
      const catalog = await generateCatalog(pack);
      const file = repoCatalogPath(pack);
      fs.writeFileSync(file, catalogJson(catalog));
      const editable = catalog.cases.filter((c) => c.editable).length;
      console.log(`Wrote ${repoRelative(process.cwd(), file)}: ${catalog.cases.length} cases (${editable} editable), ${catalog.otherSuites.length} other suites`);
    }
  } catch (err) {
    console.error(err instanceof Error ? err.message : String(err));
    process.exitCode = 1;
  }
}

if (process.argv[1] === fileURLToPath(import.meta.url)) void main(process.argv.slice(2));
