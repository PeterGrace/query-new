import fs from 'node:fs';
import { afterEach, describe, expect, it } from 'vitest';
import { clearCollector, collectorPath, readCollected, recordCaseResult, startCollector } from './collector';
import type { CaseResult } from './types';

const result = (caseId: string) => ({ caseId }) as unknown as CaseResult;

describe('collector', () => {
  // Only ever remove a file this test started. clearCollector() without the env var would fall back
  // to the shared .current.jsonl, which a suite running at the same time may be writing to.
  afterEach(() => {
    if (process.env.EVAL_COLLECTOR_FILE) clearCollector();
    delete process.env.EVAL_COLLECTOR_FILE;
  });

  it('gives the run its own file and publishes the path through the environment', () => {
    const file = startCollector();
    expect(collectorPath()).toBe(file);
    expect(process.env.EVAL_COLLECTOR_FILE).toBe(file);
    recordCaseResult(result('a'));
    recordCaseResult(result('b'));
    expect(readCollected().map((c) => c.caseId)).toEqual(['a', 'b']);
  });

  it('two runs never share a file, so one finishing cannot wipe the other', () => {
    const first = startCollector();
    recordCaseResult(result('first-run-case'));

    // A concurrent run in another process: its own file, cleared when it finishes.
    const second = startCollector();
    recordCaseResult(result('second-run-case'));
    clearCollector();
    expect(second).not.toBe(first);
    expect(fs.existsSync(second)).toBe(false);

    // The first run's file and results are untouched.
    process.env.EVAL_COLLECTOR_FILE = first;
    expect(readCollected().map((c) => c.caseId)).toEqual(['first-run-case']);
  });

  it('clearCollector removes this run\'s file', () => {
    const file = startCollector();
    clearCollector();
    expect(fs.existsSync(file)).toBe(false);
  });
});
