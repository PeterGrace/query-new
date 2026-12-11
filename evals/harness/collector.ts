import fs from 'node:fs';
import path from 'node:path';
import { randomBytes } from 'node:crypto';
import type { CaseResult, OverrideNote } from './types';

/**
 * Cross-file result collector. Each case test appends its CaseResult as one JSON
 * line; the vitest globalSetup teardown reads them all to build the report. A
 * file (not module state) is used because globalSetup runs in a different
 * context from the test files.
 *
 * Every run owns its file. `startCollector` (globalSetup) picks a unique path, stamps it into
 * EVAL_COLLECTOR_FILE and the forked test workers inherit it, so two vitest processes running at
 * once (a full suite plus a single-case rerun, say) can no longer reset or clear each other's
 * results. Without the env var (tests run outside globalSetup) it falls back to a fixed path.
 */
const RESULTS_DIR = path.join(process.cwd(), 'evals', 'results');
const FALLBACK_PATH = path.join(RESULTS_DIR, '.current.jsonl');

export function collectorPath(): string {
  return process.env.EVAL_COLLECTOR_FILE || FALLBACK_PATH;
}

/** Begin a run: allocate this run's own file (empty) and publish its path to the workers. */
export function startCollector(): string {
  fs.mkdirSync(RESULTS_DIR, { recursive: true });
  const file = path.join(RESULTS_DIR, `.current-${Date.now()}-${process.pid}-${randomBytes(3).toString('hex')}.jsonl`);
  fs.writeFileSync(file, '');
  process.env.EVAL_COLLECTOR_FILE = file;
  return file;
}

export function recordCaseResult(result: CaseResult): void {
  const file = collectorPath();
  fs.mkdirSync(path.dirname(file), { recursive: true });
  fs.appendFileSync(file, JSON.stringify(result) + '\n');
}

export function readCollected(): CaseResult[] {
  const file = collectorPath();
  if (!fs.existsSync(file)) return [];
  return fs
    .readFileSync(file, 'utf8')
    .split('\n')
    .filter((line) => line.trim().length > 0)
    .map((line) => JSON.parse(line) as CaseResult);
}

/** What the run's UI overrides did (overrides.ts): a file next to the results', as a skipped case records no result. */
function overrideNotesPath(): string {
  return collectorPath().replace(/\.jsonl$/, '') + '.overrides.jsonl';
}

export function recordOverrideNote(note: OverrideNote): void {
  const file = overrideNotesPath();
  fs.mkdirSync(path.dirname(file), { recursive: true });
  fs.appendFileSync(file, JSON.stringify(note) + '\n');
}

export function readOverrideNotes(): OverrideNote[] {
  const file = overrideNotesPath();
  if (!fs.existsSync(file)) return [];
  return fs
    .readFileSync(file, 'utf8')
    .split('\n')
    .filter((line) => line.trim().length > 0)
    .map((line) => JSON.parse(line) as OverrideNote);
}

/** Remove this run's files and forget its path. */
export function clearCollector(): void {
  const file = collectorPath();
  if (fs.existsSync(file)) fs.rmSync(file);
  if (fs.existsSync(overrideNotesPath())) fs.rmSync(overrideNotesPath());
  if (process.env.EVAL_COLLECTOR_FILE === file) delete process.env.EVAL_COLLECTOR_FILE;
}
