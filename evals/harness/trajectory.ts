import fs from 'node:fs';
import path from 'node:path';
import { randomBytes } from 'node:crypto';
import { transcriptToOpenAIMessages } from 'zidane';
import type { RunTranscript } from '@/lib/agent/zidane/run-transcript';
import { ANSWER_JUDGE_MODEL, JUDGE_MODEL, answerCheckEnabled } from '../config';
import { redactSecrets } from './redact';
import { RESULTS_DIR } from './report';
import { trajectoriesPathFor } from './trajectory-paths';
import type { CaseResult, EvalCase, EvalTrace } from './types';

/**
 * Full trajectories of an eval run, one JSON file per case (per repeat with
 * EVAL_REPEAT): system prompt, tool specs, every message with its tool calls
 * and results, the final answer, the grades and the model ids. Results files
 * keep scores and tool names only, and the run's rows are deleted after each
 * case, so this is the record to review or share a run by (`npm run eval:zip`).
 *
 * globalSetup opens a staging directory and publishes it in EVAL_TRAJECTORY_DIR,
 * which the forked workers inherit (like the collector's file); its teardown
 * moves it next to the results file as `<timestamp>.trajectories/`. Saving is
 * best-effort and happens after grading, so it never changes or fails a case;
 * a case whose grading throws is saved ungraded (grade-and-save.ts).
 */

export const TRAJECTORY_SCHEMA_VERSION = 1;

/** In place of a CaseResult when grading threw: the trajectory records the run and why it has no grades. */
export interface GradingFailure {
  gradeError: string;
}

export interface CaseTrajectory {
  schemaVersion: number;
  caseId: string;
  mode: EvalCase['mode'];
  prompt: string;
  /** Prior turns the case seeded the conversation with. */
  history: NonNullable<EvalCase['history']>;
  run: {
    runId: string;
    status: EvalTrace['status'];
    error?: string;
    attempts: number;
    retriedErrors: string[];
    infraFailure: boolean;
    durationMs: number;
  };
  models: {
    /** The agent's model: as requested, and as sent to the provider. */
    agent: { requested: string | null; sent: string | null };
    provider: string | null;
    /** Grades data_quality and adjudicates routing near-misses. */
    judge: string;
    /** Grades answer_accuracy; null when the case has no such check (not a routing case, or ROUTING_VERIFY_ANSWER=0). */
    answerJudge: string | null;
    /** Every model call the run made, by source (main, subagent, memory_extractor, ...). */
    calls: { source: string; model: string; count: number }[];
  };
  /** System prompt of the run's last model request, as sent. */
  system: string | null;
  /** Tool specs the model was offered, in the provider's format. */
  tools: unknown[];
  /** The conversation in OpenAI chat format (system, user, assistant tool_calls, tool results). */
  messages: unknown[];
  /** The same conversation as zidane session turns: lossless, with thinking blocks. */
  transcript: RunTranscript['turns'];
  subagents: RunTranscript['subagents'];
  /** Tool calls with their results as the run reported them, sub-agents' included. */
  toolCalls: EvalTrace['toolCalls'];
  finalAnswer: string;
  artifacts: EvalTrace['artifacts'];
  /** Why the case has no grades (empty `grades`, null scores): grading threw. */
  gradeError?: string;
  grades: CaseResult['grades'];
  overall: number | null;
  passed: boolean | null;
  passThreshold: number | null;
  routing?: CaseResult['routing'];
  tokens: EvalTrace['tokens'];
  judgeTokens: CaseResult['judgeTokens'] | null;
  efficiency?: CaseResult['efficiency'];
}

/** The directory this run's trajectories go to, or undefined outside a suite run. */
export function trajectoryDir(): string | undefined {
  return process.env.EVAL_TRAJECTORY_DIR || undefined;
}

/** Begin a run: create its staging directory under `root` and publish it to the workers. */
export function startTrajectories(root: string = RESULTS_DIR): string {
  const dir = path.join(root, `.trajectories-${Date.now()}-${process.pid}-${randomBytes(3).toString('hex')}`);
  fs.mkdirSync(dir, { recursive: true });
  process.env.EVAL_TRAJECTORY_DIR = dir;
  return dir;
}

/**
 * End a run: move its trajectories next to `resultsFile` (`<stem>.trajectories`)
 * and return that path. Returns null, removing the staging directory, when no
 * case saved one or the run wrote no results file.
 */
export function finishTrajectories(resultsFile: string | null): string | null {
  const dir = trajectoryDir();
  delete process.env.EVAL_TRAJECTORY_DIR;
  if (!dir || !fs.existsSync(dir)) return null;
  if (!resultsFile || fs.readdirSync(dir).length === 0) {
    fs.rmSync(dir, { recursive: true, force: true });
    return null;
  }
  const target = trajectoriesPathFor(resultsFile);
  fs.renameSync(dir, target);
  return target;
}

function modelCallCounts(trace: EvalTrace): CaseTrajectory['models']['calls'] {
  const counts = new Map<string, { source: string; model: string; count: number }>();
  for (const call of trace.modelCalls ?? []) {
    const key = `${call.source}\u0000${call.model}`;
    const entry = counts.get(key) ?? { source: call.source, model: call.model, count: 0 };
    entry.count += 1;
    counts.set(key, entry);
  }
  return [...counts.values()];
}

/** The conversation in OpenAI chat format, led by the system prompt the run sent. */
function chatMessages(transcript: RunTranscript | undefined): unknown[] {
  if (!transcript) return [];
  // Not strict: a run cut off mid-tool-call still exports what it said.
  const messages = transcriptToOpenAIMessages(transcript.turns, { strictToolPairing: false });
  const leadsWithSystem = messages[0]?.role === 'system';
  return transcript.system !== null && !leadsWithSystem ? [{ role: 'system', content: transcript.system }, ...messages] : messages;
}

/** How a case was graded, or why it was not. */
function grading(result: CaseResult | GradingFailure): Pick<CaseTrajectory, 'gradeError' | 'grades' | 'overall' | 'passed' | 'passThreshold' | 'routing' | 'judgeTokens' | 'efficiency'> {
  if ('gradeError' in result) {
    return { gradeError: result.gradeError, grades: [], overall: null, passed: null, passThreshold: null, judgeTokens: null };
  }
  return {
    grades: result.grades,
    overall: result.overall,
    passed: result.passed,
    passThreshold: result.passThreshold,
    routing: result.routing,
    judgeTokens: result.judgeTokens,
    efficiency: result.efficiency,
  };
}

/** One case's trajectory: what the run sent and did (`transcript`, `trace`) and how it was graded (`result`). */
export function buildTrajectory(
  evalCase: EvalCase,
  trace: EvalTrace,
  transcript: RunTranscript | undefined,
  result: CaseResult | GradingFailure,
): CaseTrajectory {
  return {
    schemaVersion: TRAJECTORY_SCHEMA_VERSION,
    caseId: evalCase.id,
    mode: evalCase.mode,
    prompt: evalCase.prompt,
    history: evalCase.history ?? [],
    run: {
      runId: trace.runId,
      status: trace.status,
      error: trace.error,
      attempts: trace.attempts ?? 1,
      retriedErrors: trace.retriedErrors ?? [],
      infraFailure: trace.infraFailure ?? false,
      durationMs: trace.durationMs,
    },
    models: {
      agent: { requested: transcript?.requestedModel ?? null, sent: transcript?.model ?? null },
      provider: transcript?.provider ?? null,
      judge: JUDGE_MODEL,
      answerJudge: evalCase.routing && answerCheckEnabled() ? ANSWER_JUDGE_MODEL : null,
      calls: modelCallCounts(trace),
    },
    system: transcript?.system ?? null,
    tools: transcript?.tools ?? [],
    messages: chatMessages(transcript),
    transcript: transcript?.turns ?? [],
    subagents: transcript?.subagents ?? [],
    toolCalls: trace.toolCalls,
    finalAnswer: trace.finalText,
    artifacts: trace.artifacts,
    ...grading(result),
    tokens: trace.tokens,
  };
}

/** A case id as a file name: `@dashboard` mirrors and repeat suffixes stay readable. */
export function trajectoryFileName(name: string): string {
  return `${name.replace(/[^\w.@-]/g, '_')}.json`;
}

/**
 * Build, redact (redact.ts) and write one case's trajectory to the run's
 * directory as `<name>.json`. A no-op outside a suite run. Never throws: a
 * trajectory that can't be saved is a warning, not a failed case.
 */
export function saveTrajectory(
  name: string,
  evalCase: EvalCase,
  trace: EvalTrace,
  transcript: RunTranscript | undefined,
  result: CaseResult | GradingFailure,
): void {
  const dir = trajectoryDir();
  if (!dir) return;
  try {
    const trajectory = redactSecrets(buildTrajectory(evalCase, trace, transcript, result));
    fs.mkdirSync(dir, { recursive: true });
    fs.writeFileSync(path.join(dir, trajectoryFileName(name)), JSON.stringify(trajectory, null, 2));
  } catch (err) {
    console.warn(`[eval] ${name}: could not save the trajectory — ${err instanceof Error ? err.message : String(err)}`);
  }
}
