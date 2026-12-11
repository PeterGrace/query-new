import { writeFileSync } from 'node:fs';
import path from 'node:path';
import { serializeEvalCase } from '../../src/lib/evals/catalog';
import { DASHBOARD_ID_SUFFIX } from './modes';
import type { CaseResult, EvalCase } from './types';

/**
 * Collect mode (EVAL_COLLECT=1, set by `npm run eval:catalog`): runAndGrade
 * records each case's catalog entry instead of running it, and global setup
 * does no database, warehouse, LLM or Slack work. See catalog-gen.ts.
 */
export function collectMode(env: Record<string, string | undefined> = process.env): boolean {
  return env.EVAL_COLLECT === '1';
}

/**
 * Write the case's catalog entry to EVAL_COLLECT_DIR, one file per case (the
 * files run in forked workers), and return a passing result so the case
 * file's own assertions hold. A case id seen twice fails the case.
 */
export async function collectCase(evalCase: EvalCase): Promise<CaseResult> {
  const dir = process.env.EVAL_COLLECT_DIR;
  if (!dir) throw new Error('[eval] EVAL_COLLECT=1 needs EVAL_COLLECT_DIR');
  // Imported here: global setup imports collectMode in vitest's main process, where the test runtime isn't loaded.
  const { expect } = await import('vitest');
  const testPath = expect.getState().testPath;
  if (!testPath) throw new Error(`[eval] collect: no test file for ${evalCase.id}`);
  const isMirror = evalCase.mode === 'dashboard' && evalCase.id.endsWith(DASHBOARD_ID_SUFFIX);
  const entry = serializeEvalCase(evalCase, {
    file: path.relative(process.cwd(), testPath).split(path.sep).join('/'),
    ...(isMirror && { mirrorOf: evalCase.id.slice(0, -DASHBOARD_ID_SUFFIX.length) }),
  });
  try {
    writeFileSync(path.join(dir, `${encodeURIComponent(evalCase.id)}.json`), JSON.stringify(entry), { flag: 'wx' });
  } catch (err) {
    if ((err as NodeJS.ErrnoException).code === 'EEXIST') throw new Error(`[eval] collect: duplicate case id ${evalCase.id}`);
    throw err;
  }
  return {
    caseId: evalCase.id,
    mode: evalCase.mode,
    weight: evalCase.weight ?? 1,
    passThreshold: evalCase.passThreshold ?? 0.7,
    status: 'completed',
    overall: 1,
    passed: true,
    grades: [],
    toolCalls: [],
    durationMs: 0,
    tokens: { input: 0, output: 0 },
    judgeTokens: { input: 0, output: 0 },
  };
}
