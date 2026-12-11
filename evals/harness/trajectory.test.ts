import { randomBytes } from 'node:crypto';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import type { SessionTurn } from 'zidane';
import type { RunTranscript } from '@/lib/agent/zidane/run-transcript';
import {
  buildTrajectory,
  finishTrajectories,
  saveTrajectory,
  startTrajectories,
  trajectoryDir,
  trajectoryFileName,
} from './trajectory';
import { JSON_TEXT_TOO_DEEP } from './redact';
import { trajectoriesPathFor } from './trajectory-paths';
import type { CaseResult, EvalCase, EvalTrace } from './types';

// The staging directory's random suffix, fixed per test where a test depends on it.
vi.mock('node:crypto', async (importOriginal) => {
  const actual = await importOriginal<typeof import('node:crypto')>();
  return { ...actual, randomBytes: vi.fn(actual.randomBytes) };
});

// What saveTrajectory redacts must not depend on the machine: its known secrets come from this env, not process.env.
const { redactEnv } = vi.hoisted(() => ({ redactEnv: { SNOWFLAKE_PASSWORD: 'correct-horse-battery' } }));
vi.mock('./redact', async (importOriginal) => {
  const actual = await importOriginal<typeof import('./redact')>();
  return { ...actual, redactSecrets: <T,>(value: T): T => actual.redactSecrets(value, actual.secretsFromEnv(redactEnv)) };
});

const evalCase: EvalCase = { id: 'arr-by-plan@dashboard', mode: 'dashboard', prompt: 'ARR by plan?' };

const trace: EvalTrace = {
  runId: 'run-1',
  sessionId: 'session-1',
  status: 'completed',
  toolCalls: [{ id: 'call-1', name: 'query_snowflake', input: { sql: 'SELECT 1' }, result: { rows: [{ N: 1 }] } }],
  finalText: 'ARR is 1.',
  artifacts: [],
  tokens: { input: 100, output: 20 },
  modelCalls: [
    { model: 'us.anthropic.claude-opus-5-5', source: 'main', input: 50, output: 10, cacheWrite: 0, cacheRead: 0 },
    { model: 'us.anthropic.claude-opus-5-5', source: 'main', input: 50, output: 10, cacheWrite: 0, cacheRead: 0 },
    { model: 'us.anthropic.claude-haiku-5-5', source: 'memory_extractor', input: 5, output: 1, cacheWrite: 0, cacheRead: 0 },
  ],
  durationMs: 1234,
};

const turns: SessionTurn[] = [
  { id: 't1', role: 'user', content: [{ type: 'text', text: 'ARR by plan?' }], createdAt: 0 },
  {
    id: 't2', role: 'assistant', createdAt: 1,
    content: [{ type: 'thinking', text: 'query it' }, { type: 'tool_call', id: 'call-1', name: 'query_snowflake', input: { sql: 'SELECT 1' } }],
  },
  { id: 't3', role: 'user', content: [{ type: 'tool_result', callId: 'call-1', output: '[{"N":1}]' }], createdAt: 2 },
  { id: 't4', role: 'assistant', content: [{ type: 'text', text: 'ARR is 1.' }], createdAt: 3 },
];

const transcript: RunTranscript = {
  model: 'us.anthropic.claude-opus-5-5',
  requestedModel: 'claude-opus-5-5',
  provider: 'bedrock',
  system: 'You are the analytics agent.',
  tools: [{ name: 'query_snowflake', input_schema: { type: 'object' } }],
  turns,
  subagents: [],
};

const result: CaseResult = {
  caseId: evalCase.id, mode: 'dashboard', weight: 1, passThreshold: 0.7, status: 'completed', overall: 0.9, passed: true,
  grades: [{ dimension: 'tool_usage', score: 0.9, checks: [{ name: 'called query_snowflake', passed: true }] }],
  toolCalls: ['query_snowflake'], durationMs: 1234, tokens: trace.tokens, judgeTokens: { input: 7, output: 3 },
};

let tmp: string;
beforeEach(() => {
  tmp = fs.mkdtempSync(path.join(os.tmpdir(), 'trajectory-test-'));
});
afterEach(() => {
  fs.rmSync(tmp, { recursive: true, force: true });
  vi.unstubAllEnvs();
  vi.restoreAllMocks();
  vi.useRealTimers();
});

describe('buildTrajectory', () => {
  it('leads the chat messages with the system prompt the run sent, then the tool call and its result', () => {
    const t = buildTrajectory(evalCase, trace, transcript, result);
    expect(t.messages).toEqual([
      { role: 'system', content: 'You are the analytics agent.' },
      { role: 'user', content: 'ARR by plan?' },
      { role: 'assistant', content: null, tool_calls: [{ id: 'call-1', type: 'function', function: { name: 'query_snowflake', arguments: '{"sql":"SELECT 1"}' } }] },
      { role: 'tool', tool_call_id: 'call-1', content: '[{"N":1}]' },
      { role: 'assistant', content: 'ARR is 1.' },
    ]);
  });

  it('keeps the lossless transcript, tool specs, final answer and grades', () => {
    const t = buildTrajectory(evalCase, trace, transcript, result);
    expect(t.transcript).toEqual(turns);
    expect(t.tools).toEqual(transcript.tools);
    expect(t.finalAnswer).toBe('ARR is 1.');
    expect(t).toMatchObject({ caseId: 'arr-by-plan@dashboard', overall: 0.9, passed: true, grades: result.grades, judgeTokens: { input: 7, output: 3 } });
  });

  it('names every model: the agent as requested and as sent, the judges, and each call source', () => {
    const t = buildTrajectory(evalCase, trace, transcript, result);
    expect(t.models).toEqual({
      agent: { requested: 'claude-opus-5-5', sent: 'us.anthropic.claude-opus-5-5' },
      provider: 'bedrock',
      judge: expect.any(String),
      answerJudge: null,
      calls: [
        { source: 'main', model: 'us.anthropic.claude-opus-5-5', count: 2 },
        { source: 'memory_extractor', model: 'us.anthropic.claude-haiku-5-5', count: 1 },
      ],
    });
  });

  it('names the answer judge on a routing case that runs the answer check', () => {
    vi.stubEnv('ROUTING_VERIFY_ANSWER', '1');
    const routed = { ...evalCase, routing: {} } as EvalCase;
    expect(buildTrajectory(routed, trace, transcript, result).models.answerJudge).toEqual(expect.any(String));
  });

  it('names no answer judge on a routing case with the answer check off', () => {
    vi.stubEnv('ROUTING_VERIFY_ANSWER', '0');
    const routed = { ...evalCase, routing: {} } as EvalCase;
    expect(buildTrajectory(routed, trace, transcript, result).models.answerJudge).toBeNull();
  });

  it('records a case whose grading threw with the error and no scores', () => {
    const t = buildTrajectory(evalCase, trace, transcript, { gradeError: 'judge unavailable' });
    expect(t).toMatchObject({ gradeError: 'judge unavailable', grades: [], overall: null, passed: null, passThreshold: null, judgeTokens: null });
  });

  it('keeps the run of a case whose grading threw', () => {
    const t = buildTrajectory(evalCase, trace, transcript, { gradeError: 'judge unavailable' });
    expect(t).toMatchObject({ finalAnswer: 'ARR is 1.', toolCalls: trace.toolCalls, transcript: turns });
  });

  it('still records a run that failed before its first model request', () => {
    const failed: EvalTrace = { ...trace, status: 'failed', error: 'no key', toolCalls: [], finalText: '' };
    const t = buildTrajectory(evalCase, failed, undefined, { ...result, overall: 0, passed: false, grades: [] });
    expect(t).toMatchObject({ system: null, messages: [], transcript: [], run: { status: 'failed', error: 'no key', attempts: 1 } });
  });
});

describe('saveTrajectory', () => {
  it('writes the case to the run directory with its secrets redacted', () => {
    vi.stubEnv('EVAL_TRAJECTORY_DIR', tmp);
    const leaky: EvalTrace = {
      ...trace,
      toolCalls: [{ name: 'get_dbt_file', input: { path: 'profiles.yml' }, result: 'url: postgresql://app:pw123456@db:5432/app password: correct-horse-battery' }],
    };
    saveTrajectory(evalCase.id, evalCase, leaky, { ...transcript, system: 'key sk-ant-api03-AbCdEfGhIjKlMnOpQrStUv' }, result);
    const text = fs.readFileSync(path.join(tmp, 'arr-by-plan@dashboard.json'), 'utf8');
    expect(text).not.toContain('correct-horse-battery');
    expect(text).not.toContain('pw123456');
    expect(text).not.toContain('sk-ant-api03');
    expect(JSON.parse(text).toolCalls[0].result).toBe('url: postgresql://[redacted]@db:5432/app password: [redacted]');
  });

  it('redacts a credential schema default in every copy of a tool result and its arguments', () => {
    vi.stubEnv('EVAL_TRAJECTORY_DIR', tmp);
    const data = { columns: [{ name: 'login', password: { type: 'string', default: 'synthetic-traj-1', enum: ['synthetic-traj-2'] } }] };
    const input = { spec: { password: { type: 'string', const: 'synthetic-traj-3' } } };
    const leaky: EvalTrace = { ...trace, toolCalls: [{ id: 'call-1', name: 'describe_tool', input, result: data }] };
    const leakyTurns: SessionTurn[] = [
      turns[0],
      { id: 't2', role: 'assistant', createdAt: 1, content: [{ type: 'tool_call', id: 'call-1', name: 'describe_tool', input }] },
      { id: 't3', role: 'user', content: [{ type: 'tool_result', callId: 'call-1', output: JSON.stringify(data) }], createdAt: 2 },
      turns[3],
    ];
    saveTrajectory(evalCase.id, evalCase, leaky, { ...transcript, turns: leakyTurns }, result);
    const text = fs.readFileSync(path.join(tmp, 'arr-by-plan@dashboard.json'), 'utf8');
    expect(text).not.toContain('synthetic-traj');
    const saved = JSON.parse(text);
    const redactedData = { columns: [{ name: 'login', password: { type: 'string', default: '[redacted]', enum: '[redacted]' } }] };
    const redactedInput = { spec: { password: { type: 'string', const: '[redacted]' } } };
    expect(saved.toolCalls[0]).toMatchObject({ input: redactedInput, result: redactedData });
    expect(saved.messages[2].tool_calls[0].function.arguments).toBe(JSON.stringify(redactedInput));
    expect(saved.messages[3].content).toBe(JSON.stringify(redactedData));
    expect(saved.transcript[1].content[0].input).toEqual(redactedInput);
    expect(saved.transcript[2].content[0].output).toBe(JSON.stringify(redactedData));
  });

  it('saves a trajectory with a too-deep JSON tool result replaced by a marker', () => {
    vi.stubEnv('EVAL_TRAJECTORY_DIR', tmp);
    const output = '{"a":'.repeat(5_000) + '{"password":"synthetic-traj-deep"}' + '}'.repeat(5_000);
    const deepTurns: SessionTurn[] = [
      turns[0],
      { id: 't2', role: 'assistant', createdAt: 1, content: [{ type: 'tool_call', id: 'call-1', name: 'query_snowflake', input: { sql: 'SELECT 1' } }] },
      { id: 't3', role: 'user', content: [{ type: 'tool_result', callId: 'call-1', output }], createdAt: 2 },
      turns[3],
    ];
    saveTrajectory(evalCase.id, evalCase, trace, { ...transcript, turns: deepTurns }, result);
    const text = fs.readFileSync(path.join(tmp, 'arr-by-plan@dashboard.json'), 'utf8');
    expect(text).not.toContain('synthetic-traj-deep');
    const saved = JSON.parse(text);
    expect(saved.messages[3].content).toBe(JSON_TEXT_TOO_DEEP);
    expect(saved.transcript[2].content[0].output).toBe(JSON_TEXT_TOO_DEEP);
  });

  it('writes nothing outside a suite run', () => {
    vi.stubEnv('EVAL_TRAJECTORY_DIR', '');
    saveTrajectory(evalCase.id, evalCase, trace, transcript, result);
    expect(fs.readdirSync(tmp)).toEqual([]);
  });

  it('warns instead of throwing when the file cannot be written', () => {
    const blocker = path.join(tmp, 'not-a-dir');
    fs.writeFileSync(blocker, '');
    vi.stubEnv('EVAL_TRAJECTORY_DIR', blocker);
    const warn = vi.spyOn(console, 'warn').mockImplementation(() => {});
    expect(() => saveTrajectory(evalCase.id, evalCase, trace, transcript, result)).not.toThrow();
    expect(String(warn.mock.calls[0][0])).toContain('arr-by-plan@dashboard: could not save the trajectory');
  });
});

describe('trajectoryFileName', () => {
  it('keeps case ids and repeat suffixes readable', () => {
    expect(trajectoryFileName('table-routing-001@dashboard.run2')).toBe('table-routing-001@dashboard.run2.json');
  });

  it('makes any other character path-safe', () => {
    expect(trajectoryFileName('../a b')).toBe('.._a_b.json');
  });
});

describe('trajectoriesPathFor', () => {
  it('names the directory after the results file', () => {
    expect(trajectoriesPathFor('/r/2026-11-07T10-00-00-000Z.json')).toBe('/r/2026-11-07T10-00-00-000Z.trajectories');
  });
});

describe('startTrajectories / finishTrajectories', () => {
  // EVAL_TRAJECTORY_DIR is stubbed first in every test, so afterEach restores it even when an assertion fails mid-test.
  beforeEach(() => {
    vi.stubEnv('EVAL_TRAJECTORY_DIR', '');
  });

  /** A staging directory holding one saved case, published as the run's. */
  function stagedRun(): string {
    const staging = path.join(tmp, '.staging');
    fs.mkdirSync(staging);
    fs.writeFileSync(path.join(staging, 'case.json'), '{}');
    vi.stubEnv('EVAL_TRAJECTORY_DIR', staging);
    return staging;
  }

  it('creates the staging directory under the given root', () => {
    const dir = startTrajectories(tmp);
    expect(path.dirname(dir)).toBe(tmp);
    expect(fs.statSync(dir).isDirectory()).toBe(true);
  });

  it('publishes the staging directory to the workers', () => {
    const dir = startTrajectories(tmp);
    expect(trajectoryDir()).toBe(dir);
  });

  it('gives two runs started in the same millisecond their own staging directories', () => {
    vi.useFakeTimers({ toFake: ['Date'] });
    vi.setSystemTime(new Date('2026-11-07T10:00:00Z'));
    vi.mocked(randomBytes)
      .mockReturnValueOnce(Buffer.from('aaaaaa', 'hex') as never)
      .mockReturnValueOnce(Buffer.from('bbbbbb', 'hex') as never);
    expect(startTrajectories(tmp)).not.toBe(startTrajectories(tmp));
  });

  it('moves the trajectories next to the results file', () => {
    const staging = stagedRun();
    const target = finishTrajectories(path.join(tmp, '2026-11-07T10-00-00-000Z.json'));
    expect(target).toBe(path.join(tmp, '2026-11-07T10-00-00-000Z.trajectories'));
    expect(fs.readdirSync(target!)).toEqual(['case.json']);
    expect(fs.existsSync(staging)).toBe(false);
  });

  it('stops publishing the directory once the run ends', () => {
    stagedRun();
    finishTrajectories(path.join(tmp, 'run.json'));
    expect(trajectoryDir()).toBeUndefined();
  });

  it('drops the trajectories of a run that wrote no results file', () => {
    const staging = stagedRun();
    expect(finishTrajectories(null)).toBeNull();
    expect(fs.existsSync(staging)).toBe(false);
  });

  it('removes a staging directory no case wrote to', () => {
    const staging = path.join(tmp, '.staging');
    fs.mkdirSync(staging);
    vi.stubEnv('EVAL_TRAJECTORY_DIR', staging);
    expect(finishTrajectories(path.join(tmp, 'run.json'))).toBeNull();
    expect(fs.existsSync(staging)).toBe(false);
  });
});
