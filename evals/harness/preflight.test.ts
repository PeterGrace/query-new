import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { resolveLlmProviderConfig, type LlmProviderConfig } from '@/lib/agent/provider-config';
import { SINGLE_ORG_ID } from '@/lib/db/schema';
import { modelsToCheck, preflightModels } from './preflight';

// The SDK is stubbed, not provider-config: model id resolution and the client
// the run builds stay real, and only the network call is faked.
const create = vi.fn();
vi.mock('@anthropic-ai/sdk', () => ({
  default: class {
    messages = { create };
  },
}));

const BEDROCK = { LLM_PROVIDER: 'bedrock', AWS_BEARER_TOKEN_BEDROCK: 'bedrock-test', BEDROCK_INFERENCE_PROFILE: '', BEDROCK_BASE_URL: '', CLASSIFIER_MODEL: '' };

// Passed in: evals/config.ts reads JUDGE_MODEL / ANSWER_JUDGE_MODEL once, at import.
const GRADERS = { judge: 'claude-haiku-5-5', answerJudge: 'claude-sonnet-5-5' };

function apiError(status: number, message: string): Error {
  return Object.assign(new Error(message), { status });
}

describe('model preflight', () => {
  let llm: LlmProviderConfig;
  beforeEach(() => {
    for (const [k, v] of Object.entries(BEDROCK)) vi.stubEnv(k, v);
    llm = { ...resolveLlmProviderConfig(undefined, SINGLE_ORG_ID), defaultModel: 'claude-opus-5-5', fastModel: 'claude-haiku-5-5', judgeModel: 'claude-sonnet-5-5' };
    create.mockReset().mockResolvedValue({ content: [{ type: 'text', text: 'OK' }], usage: { input_tokens: 1, output_tokens: 1 } });
    vi.spyOn(console, 'log').mockImplementation(() => {});
    vi.spyOn(console, 'warn').mockImplementation(() => {});
  });
  const check = (answerCheck = false) => modelsToCheck(llm, answerCheck, GRADERS);
  afterEach(() => {
    vi.unstubAllEnvs();
    vi.restoreAllMocks();
  });

  it('checks each served model once, under every role that uses it', () => {
    expect(check(true)).toEqual([
      { roles: ['llm.defaultModel'], model: 'claude-opus-5-5', served: 'anthropic.claude-opus-5-5' },
      { roles: ['llm.fastModel', 'JUDGE_MODEL'], model: 'claude-haiku-5-5', served: 'anthropic.claude-haiku-5-5' },
      { roles: ['llm.judgeModel', 'ANSWER_JUDGE_MODEL'], model: 'claude-sonnet-5-5', served: 'anthropic.claude-sonnet-5-5' },
    ]);
    // ROUTING_VERIFY_ANSWER=0: the answer judge never runs, so it isn't checked.
    expect(check(false).flatMap((m) => m.roles)).not.toContain('ANSWER_JUDGE_MODEL');
  });

  it('checks a CLASSIFIER_MODEL override, which the classifier sends instead of llm.fastModel', () => {
    vi.stubEnv('CLASSIFIER_MODEL', 'claude-opus-4-8');
    expect(check()).toContainEqual({ roles: ['CLASSIFIER_MODEL'], model: 'claude-opus-4-8', served: 'anthropic.claude-opus-4-8' });
  });

  it('checks a served model once per project it is sent under', () => {
    // Bedrock serves claude-sonnet-4-6 as claude-opus-4-8, but each call takes its project from its own catalog entry.
    const entry = { label: '', adminOnly: false, enabled: true };
    const judged: LlmProviderConfig = {
      ...llm,
      models: [{ ...entry, id: 'claude-opus-4-8', workspaceId: undefined }, { ...entry, id: 'claude-sonnet-4-6', workspaceId: 'ws-judge' }],
      defaultModel: 'claude-opus-4-8',
      judgeModel: 'claude-sonnet-4-6',
    };
    expect(modelsToCheck(judged, false, GRADERS).filter((m) => m.served === 'anthropic.claude-opus-4-8')).toEqual([
      { roles: ['llm.defaultModel'], model: 'claude-opus-4-8', served: 'anthropic.claude-opus-4-8' },
      { roles: ['llm.judgeModel'], model: 'claude-sonnet-4-6', served: 'anthropic.claude-opus-4-8' },
    ]);
  });

  it('sends one small request per model, in the shape the run uses', async () => {
    await preflightModels(llm, check());
    expect(create).toHaveBeenCalledTimes(3);
    type Params = { model: string; max_tokens: number; messages: unknown; temperature?: number; thinking?: unknown };
    const byModel: Record<string, Params> = Object.fromEntries(create.mock.calls.map(([p]) => [(p as Params).model, p as Params]));
    expect(Object.keys(byModel).sort()).toEqual(['anthropic.claude-haiku-5-5', 'anthropic.claude-opus-5-5', 'anthropic.claude-sonnet-5-5']);
    for (const p of Object.values(byModel)) {
      expect(p.max_tokens).toBeLessThanOrEqual(64);
      expect(p.messages).toEqual([{ role: 'user', content: 'Reply with OK.' }]);
      expect(p.temperature).toBeUndefined();
    }
    // Haiku 5.5 thinks by default; Opus 5.5 rejects thinking: disabled.
    expect(byModel['anthropic.claude-haiku-5-5'].thinking).toEqual({ type: 'disabled' });
    expect(byModel['anthropic.claude-opus-5-5'].thinking).toBeUndefined();
  });

  it('fails naming the role, the model, the provider and the error when a model 404s', async () => {
    create.mockImplementation(async (p: { model: string }) => {
      if (p.model === 'anthropic.claude-haiku-5-5') throw apiError(404, "404 The model 'anthropic.claude-haiku-5-5' does not exist");
      return { content: [], usage: { input_tokens: 1, output_tokens: 1 } };
    });
    await expect(preflightModels(llm, check())).rejects.toThrow(
      'Model preflight failed on bedrock (https://bedrock-mantle.us-east-1.api.aws/anthropic, from env):\n' +
        "  llm.fastModel, JUDGE_MODEL: claude-haiku-5-5 (sent as anthropic.claude-haiku-5-5): 404 The model 'anthropic.claude-haiku-5-5' does not exist",
    );
  });

  it('fails on a rejected key and lists every failing model', async () => {
    create.mockRejectedValue(apiError(401, '401 invalid api key'));
    const err = await preflightModels(llm, check()).catch((e: Error) => e);
    expect((err as Error).message.split('\n').slice(1).sort()).toEqual([
      '  llm.defaultModel: claude-opus-5-5 (sent as anthropic.claude-opus-5-5): 401 invalid api key',
      '  llm.fastModel, JUDGE_MODEL: claude-haiku-5-5 (sent as anthropic.claude-haiku-5-5): 401 invalid api key',
      '  llm.judgeModel: claude-sonnet-5-5 (sent as anthropic.claude-sonnet-5-5): 401 invalid api key',
    ]);
  });

  it('only warns on overload, rate limits and dropped connections: the cases retry those', async () => {
    create
      .mockRejectedValueOnce(apiError(529, 'Overloaded'))
      .mockRejectedValueOnce(apiError(429, 'rate limited'))
      .mockRejectedValueOnce(Object.assign(new Error('Connection error.'), { name: 'APIConnectionError' }));
    await expect(preflightModels(llm, check())).resolves.toBeUndefined();
    expect(console.warn).toHaveBeenCalledTimes(3);
  });

  it('only warns on request and lock timeouts (408, 409): the SDK retries those as transient', async () => {
    create.mockRejectedValueOnce(apiError(408, 'Request timeout')).mockRejectedValueOnce(apiError(409, 'Conflict'));
    await expect(preflightModels(llm, check())).resolves.toBeUndefined();
    expect(console.warn).toHaveBeenCalledTimes(2);
  });

  it('fails when the key cannot be resolved, before any request', async () => {
    vi.stubEnv('AWS_BEARER_TOKEN_BEDROCK', '');
    await expect(preflightModels(llm, check())).rejects.toThrow(/Model preflight failed on bedrock/);
    expect(create).not.toHaveBeenCalled();
  });
});
