import { mkdtempSync, readdirSync, readFileSync, rmSync } from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { evalCaseHash } from '@/lib/evals/catalog';
import type { RunTranscript } from '@/lib/agent/zidane/run-transcript';
import { runAndGrade } from './index';
import { runAgentCaseWithRetry } from './driver';
import { gradeCase } from './grade';
import { dumpTrace } from './trace-dump';
import { saveTrajectory } from './trajectory';
import { caseForRun } from './overrides';
import type { CaseResult, EvalCase, EvalTrace } from './types';

vi.mock('./driver', () => ({ runAgentCaseWithRetry: vi.fn() }));
vi.mock('./grade', () => ({ gradeCase: vi.fn() }));
vi.mock('./snowflake', () => ({ getEvalConnection: vi.fn(async () => null) }));
vi.mock('./collector', () => ({ recordCaseResult: vi.fn() }));
vi.mock('./trace-dump', () => ({ dumpTrace: vi.fn() }));
vi.mock('./trajectory', () => ({ saveTrajectory: vi.fn() }));
vi.mock('./overrides', () => ({ caseForRun: vi.fn() }));

const evalCase: EvalCase = { id: 'list-tables', mode: 'analytics', prompt: 'List the tables.' };
const trace = { runId: 'r', sessionId: 's', status: 'completed', toolCalls: [], finalText: 'done', artifacts: [], tokens: { input: 1, output: 1 }, durationMs: 1 } as EvalTrace;
const transcript = { system: 'prompt', turns: [] } as unknown as RunTranscript;
const result = { caseId: 'list-tables', overall: 1, passed: true } as CaseResult;
const ctx = { skip: vi.fn((): never => { throw new Error('skipped'); }) };

describe('runAndGrade', () => {
  beforeEach(() => {
    vi.mocked(runAgentCaseWithRetry).mockReset().mockResolvedValue({ ...trace, transcript });
    vi.mocked(gradeCase).mockReset().mockResolvedValue(result);
    vi.mocked(saveTrajectory).mockReset();
    vi.mocked(dumpTrace).mockReset();
    vi.mocked(caseForRun).mockReset().mockImplementation(async (c) => c);
  });

  it('runs and grades the case with its UI override (overrides.ts)', async () => {
    const overridden = { ...evalCase, judgeRubric: 'From the UI.' };
    vi.mocked(caseForRun).mockResolvedValue(overridden);
    await runAndGrade(evalCase, ctx);
    expect(caseForRun).toHaveBeenCalledWith(evalCase, ctx);
    expect(runAgentCaseWithRetry).toHaveBeenCalledWith(overridden);
    expect(vi.mocked(gradeCase).mock.calls[0][0]).toBe(overridden);
    expect(saveTrajectory).toHaveBeenCalledWith('list-tables', overridden, trace, transcript, result);
  });

  it('grades the trace without the transcript, so scores are what they were before trajectories', async () => {
    await runAndGrade(evalCase, ctx);
    expect(vi.mocked(gradeCase).mock.calls[0][1]).toEqual(trace);
  });

  it('dumps the trace without the transcript', async () => {
    await runAndGrade(evalCase, ctx);
    expect(vi.mocked(dumpTrace).mock.calls[0][1]).toEqual(trace);
  });

  it("saves the case's trajectory with its transcript and grades", async () => {
    await expect(runAndGrade(evalCase, ctx)).resolves.toBe(result);
    expect(saveTrajectory).toHaveBeenCalledWith('list-tables', evalCase, trace, transcript, result);
  });

  it('saves the trajectory ungraded, with the error, when grading throws', async () => {
    vi.mocked(gradeCase).mockRejectedValue(new Error('judge unavailable'));
    await runAndGrade(evalCase, ctx).catch(() => {});
    expect(saveTrajectory).toHaveBeenCalledWith('list-tables', evalCase, trace, transcript, { gradeError: 'judge unavailable' });
  });

  it('still fails the case with the grading error', async () => {
    vi.mocked(gradeCase).mockRejectedValue(new Error('judge unavailable'));
    await expect(runAndGrade(evalCase, ctx)).rejects.toThrow('judge unavailable');
  });

  describe('in collect mode', () => {
    let dir: string;
    beforeEach(() => {
      dir = mkdtempSync(path.join(os.tmpdir(), 'collect-'));
      vi.stubEnv('EVAL_COLLECT', '1');
      vi.stubEnv('EVAL_COLLECT_DIR', dir);
    });
    afterEach(() => {
      vi.unstubAllEnvs();
      rmSync(dir, { recursive: true, force: true });
    });

    it('records the case instead of running it, and passes it', async () => {
      const result = await runAndGrade({ ...evalCase, passThreshold: 0.9 }, ctx);
      expect(runAgentCaseWithRetry).not.toHaveBeenCalled();
      // The catalog is the repo's: no override is read or applied.
      expect(caseForRun).not.toHaveBeenCalled();
      expect(result).toMatchObject({ caseId: 'list-tables', status: 'completed', overall: 1, passed: true });
      const [file] = readdirSync(dir);
      const entry = JSON.parse(readFileSync(path.join(dir, file), 'utf8'));
      expect(entry).toMatchObject({ id: 'list-tables', file: 'evals/harness/index.test.ts', editable: true });
      expect(entry.hash).toBe(evalCaseHash({ ...evalCase, passThreshold: 0.9 }));
    });

    it('names the chat case a dashboard mirror came from', async () => {
      await runAndGrade({ ...evalCase, id: 'list-tables@dashboard', mode: 'dashboard' }, ctx);
      const entry = JSON.parse(readFileSync(path.join(dir, readdirSync(dir)[0]), 'utf8'));
      expect(entry.mirrorOf).toBe('list-tables');
    });

    it('fails a case id recorded twice', async () => {
      await runAndGrade(evalCase, ctx);
      await expect(runAndGrade(evalCase, ctx)).rejects.toThrow('duplicate case id list-tables');
    });
  });
});
