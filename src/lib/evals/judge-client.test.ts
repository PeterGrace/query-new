import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { getLlmProviderConfig, resolveLlmProviderConfig, type LlmProviderConfig } from '@/lib/agent/provider-config';
import { SINGLE_ORG_ID } from '@/lib/db/schema';
import { gradeWithJudge } from './judge';
import type { EvalTrace, GradableCase } from './types';

const sdk = vi.hoisted(() => ({ create: vi.fn() }));
vi.mock('@anthropic-ai/sdk', () => ({
  default: class {
    messages = { create: sdk.create };
  },
}));
vi.mock('@/lib/agent/provider-config', async (importOriginal) => ({
  ...(await importOriginal<typeof import('@/lib/agent/provider-config')>()),
  getLlmProviderConfig: vi.fn(),
}));

// The deployment org: its provider comes from the env, so no stored key is needed here.
const ORG = SINGLE_ORG_ID;
const evalCase: GradableCase = { id: 'c', mode: 'analytics', prompt: 'Revenue?', judgeRubric: 'States revenue.' };
const trace = { finalText: 'Revenue was 42.', toolCalls: [] } as unknown as EvalTrace;

describe('gradeWithJudge picks its model per org', () => {
  beforeEach(() => {
    vi.stubEnv('LLM_PROVIDER', 'anthropic');
    vi.stubEnv('ANTHROPIC_API_KEY', 'test-key');
    const llm: LlmProviderConfig = { ...resolveLlmProviderConfig(undefined, ORG), judgeModel: 'claude-org-judge' };
    vi.mocked(getLlmProviderConfig).mockReset().mockResolvedValue(llm);
    sdk.create.mockReset().mockResolvedValue({ content: [{ type: 'text', text: '{"score": 0.8, "rationale": "ok"}' }], usage: { input_tokens: 5, output_tokens: 7 } });
  });
  afterEach(() => {
    vi.unstubAllEnvs();
  });

  it("uses the org's provider and its llm.judgeModel by default", async () => {
    const v = await gradeWithJudge({ orgId: ORG }, evalCase, trace, null);
    expect(getLlmProviderConfig).toHaveBeenCalledWith(ORG);
    expect(sdk.create).toHaveBeenCalledWith(expect.objectContaining({ model: 'claude-org-judge' }));
    expect(v).toEqual({ score: 0.8, rationale: 'ok', usage: { input: 5, output: 7 } });
  });

  it('uses the model it is given', async () => {
    await gradeWithJudge({ orgId: ORG, model: 'claude-haiku-4-5' }, evalCase, trace, null);
    expect(sdk.create).toHaveBeenCalledWith(expect.objectContaining({ model: 'claude-haiku-4-5' }));
  });
});
