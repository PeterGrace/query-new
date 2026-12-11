import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { resolveLlmProviderConfig, getLlmProviderConfig, type LlmProviderConfig } from '@/lib/agent/provider-config';
import { SINGLE_ORG_ID } from '@/lib/db/schema';
import { ANSWER_JUDGE_MODEL, JUDGE_MODEL } from '../../config';
import type { EvalCase, EvalTrace, TableRoutingExpectation } from '../types';
import type { ReferencedModels } from './routing-extract';
import { judgeAnswerAgainstReference, type ReferenceResult } from './answer-check';
import { gradeWithJudge } from './judge';
import { judgeRouting } from './routing-judge';

// The SDK and the provider lookup are stubbed; buildAnthropicClient and its
// project headers stay real, so this sees the client each grader builds.
const sdk = vi.hoisted(() => ({ options: vi.fn(), create: vi.fn() }));
vi.mock('@anthropic-ai/sdk', () => ({
  default: class {
    messages = { create: sdk.create };
    constructor(options: unknown) {
      sdk.options(options);
    }
  },
}));
// evals/config.ts reads JUDGE_MODEL / ANSWER_JUDGE_MODEL from the env at import: pin
// distinct ids so each grader's project is told apart whatever the env holds.
vi.mock('../../config', async (importOriginal) => ({
  ...(await importOriginal<typeof import('../../config')>()),
  JUDGE_MODEL: 'claude-haiku-5-5',
  ANSWER_JUDGE_MODEL: 'claude-sonnet-5-5',
}));
vi.mock('@/lib/agent/provider-config', async (importOriginal) => ({
  ...(await importOriginal<typeof import('@/lib/agent/provider-config')>()),
  getLlmProviderConfig: vi.fn(),
}));

const BEDROCK = { LLM_PROVIDER: 'bedrock', AWS_BEARER_TOKEN_BEDROCK: 'bedrock-test', BEDROCK_INFERENCE_PROFILE: '', BEDROCK_BASE_URL: '' };
const entry = { label: '', adminOnly: false, enabled: true };
const trace = { finalText: 'Revenue was 42.', toolCalls: [] } as unknown as EvalTrace;

/** The anthropic-workspace-id header of the one client the grader built. */
function sentProject(): string | undefined {
  expect(sdk.options).toHaveBeenCalledOnce();
  const [options] = sdk.options.mock.calls[0] as [{ defaultHeaders?: Record<string, string> }];
  return options.defaultHeaders?.['anthropic-workspace-id'];
}

describe('graders send their model under its catalog project', () => {
  beforeEach(() => {
    for (const [k, v] of Object.entries(BEDROCK)) vi.stubEnv(k, v);
    const llm: LlmProviderConfig = {
      ...resolveLlmProviderConfig(undefined, SINGLE_ORG_ID),
      models: [
        { ...entry, id: JUDGE_MODEL, workspaceId: 'ws-judge' },
        { ...entry, id: ANSWER_JUDGE_MODEL, workspaceId: 'ws-answer-judge' },
      ],
    };
    vi.mocked(getLlmProviderConfig).mockResolvedValue(llm);
    sdk.options.mockReset();
    sdk.create.mockReset();
    vi.spyOn(console, 'log').mockImplementation(() => {});
  });
  afterEach(() => {
    vi.unstubAllEnvs();
    vi.restoreAllMocks();
  });

  it('the answer judge (gradeWithJudge) pins JUDGE_MODEL to its project', async () => {
    sdk.create.mockResolvedValue({ content: [{ type: 'text', text: '{"score": 1, "rationale": "ok"}' }], usage: { input_tokens: 1, output_tokens: 1 } });
    await gradeWithJudge({ id: 'c', prompt: 'Revenue?', mode: 'analytics' } as unknown as EvalCase, trace, null);
    expect(sentProject()).toBe('ws-judge');
  });

  it('the routing judge pins JUDGE_MODEL to its project', async () => {
    sdk.create.mockResolvedValue({ content: [{ type: 'text', text: '{"verdict":"correct","rationale":"ok"}' }], usage: { input_tokens: 1, output_tokens: 1 } });
    const referenced = { sqlTables: [], cubes: [], describedTables: [], dbtModels: [] } as unknown as ReferencedModels;
    await judgeRouting({ expectedTables: ['fact_a'], rationale: 'r' } as unknown as TableRoutingExpectation, referenced, 'Revenue?');
    expect(sentProject()).toBe('ws-judge');
  });

  it('the reference answer check pins ANSWER_JUDGE_MODEL to its project', async () => {
    const reference: ReferenceResult = { sql: 'select 42 as revenue', rows: [{ REVENUE: 42 }], truncated: false, rowCount: 1, totals: { REVENUE: 42 } };
    sdk.create.mockResolvedValue({ content: [{ type: 'text', text: '{"verdict":"correct","rationale":"ok"}' }], usage: { input_tokens: 1, output_tokens: 1 } });
    await judgeAnswerAgainstReference('Revenue?', trace, reference);
    expect(sentProject()).toBe('ws-answer-judge');
  });
});
