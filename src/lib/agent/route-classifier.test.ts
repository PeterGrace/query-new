import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { SINGLE_ORG_ID } from '@/lib/db/schema';

/**
 * Provider-shape guard for the classifier request.
 *
 * The heavy behavioural eval (the pack's route-prompt eval, `packs/<pack>/evals/cases/route-prompt.eval.ts`) grades answer
 * quality, but it only ever runs against the direct Anthropic API — which is
 * how `output_config.format` shipped to a Bedrock-only production and 400'd
 * every call. These tests are deterministic and free, so they run in `npm test`
 * and assert the one thing the eval structurally cannot: that the request body
 * matches what the *configured* provider will accept.
 */

const PROVIDER_VARS = ['LLM_PROVIDER', 'AWS_BEARER_TOKEN_BEDROCK', 'ANTHROPIC_API_KEY', 'CLASSIFIER_MODEL'] as const;

let savedEnv: Record<string, string | undefined>;
const create = vi.fn();

// The SDK is stubbed, not provider-config: everything under test —
// resolveModelId, supportsStructuredOutputs, the request builder — has to stay
// real, and the provider is resolved from env on every call.
vi.mock('@anthropic-ai/sdk', () => ({
  default: class {
    messages = { create };
  },
}));
// No stored org config, so the provider comes from the env each case sets.
vi.mock('@/lib/org-config/current', () => ({
  getOrgLlmSection: async () => undefined,
}));

beforeEach(() => {
  savedEnv = {};
  for (const k of PROVIDER_VARS) savedEnv[k] = process.env[k];
  create.mockReset();
  create.mockResolvedValue({
    model: 'test-model',
    usage: { input_tokens: 1, output_tokens: 1 },
    stop_reason: 'end_turn',
    content: [{ type: 'text', text: '{"reason":"r","mode":"chat"}' }],
  });
});

afterEach(() => {
  for (const k of PROVIDER_VARS) {
    if (savedEnv[k] === undefined) delete process.env[k];
    else process.env[k] = savedEnv[k];
  }
  vi.resetModules();
});

async function classifyWith(overrides: Partial<Record<(typeof PROVIDER_VARS)[number], string>>) {
  for (const k of PROVIDER_VARS) delete process.env[k];
  Object.assign(process.env, overrides);
  vi.resetModules();
  const { classifyPrompt } = await import('./route-classifier');
  // The deployment's own org: the only one the env provider (and CLASSIFIER_MODEL) applies to.
  const result = await classifyPrompt('how many users signed up last week', { orgId: SINGLE_ORG_ID });
  // Last call, not first: tests that compare two providers call this twice.
  const params = create.mock.calls.at(-1)![0] as Record<string, unknown>;
  return { result, params };
}

const DIRECT = { ANTHROPIC_API_KEY: 'sk-ant-test' } as const;
const BEDROCK = { LLM_PROVIDER: 'bedrock', AWS_BEARER_TOKEN_BEDROCK: 'bedrock-test' } as const;

describe('classifyPrompt request shape', () => {
  it('sends the json_schema output_config on the direct Anthropic API', async () => {
    const { params } = await classifyWith(DIRECT);
    expect(params.output_config).toEqual({
      format: { type: 'json_schema', schema: expect.objectContaining({ type: 'object' }) },
    });
  });

  // The regression: the Mantle gateway rejects the field with
  // `output_config.format: Extra inputs are not permitted` before the model is
  // reached, and the route swallows the 400 into mode:'chat' — so every prompt
  // silently routed to chat, with no dashboard runs at all.
  it('sends no output_config on Bedrock', async () => {
    const { params } = await classifyWith(BEDROCK);
    expect(params.output_config).toBeUndefined();
    expect('output_config' in params).toBe(false);
  });

  // Whatever the schema stops enforcing, the prompt has to state.
  it('appends the strict-JSON rule to the prompt only on Bedrock', async () => {
    const { params: direct } = await classifyWith(DIRECT);
    expect(direct.system).not.toContain('exactly one JSON object');

    const { params: bedrock } = await classifyWith(BEDROCK);
    expect(bedrock.system).toContain('exactly one JSON object');
    expect(bedrock.system).toContain('"mode":"dashboard"|"chat"');
  });

  // Sampling params are a 400 on current-generation models. The eval's F8 guard
  // covers this against a live model; this is the free version.
  it('sends no sampling params on either provider', async () => {
    for (const env of [DIRECT, BEDROCK]) {
      const { params } = await classifyWith(env);
      expect(params.temperature).toBeUndefined();
      expect(params.top_p).toBeUndefined();
      expect(params.top_k).toBeUndefined();
    }
  });

  // Haiku 4.5 doesn't think unless asked, so no `thinking` field is sent
  // (thinkingOffFor only disables it for the Haiku 5 line).
  it('runs Haiku 4.5 without a thinking field on either provider', async () => {
    const { params: direct } = await classifyWith(DIRECT);
    expect(direct.model).toBe('claude-haiku-4-5');
    expect(direct.thinking).toBeUndefined();

    const { params: bedrock } = await classifyWith(BEDROCK);
    expect(bedrock.model).toBe('anthropic.claude-haiku-4-5');
    expect(bedrock.thinking).toBeUndefined();
  });

  // Opus 5.5 rejects `thinking: disabled` with a 400, and the route swallows
  // that into mode:'chat' — an override must not inherit the Haiku setting.
  it('sends no thinking param when CLASSIFIER_MODEL overrides to Opus 5.5', async () => {
    const { params } = await classifyWith({ ...DIRECT, CLASSIFIER_MODEL: 'claude-opus-5-5' });
    expect(params.model).toBe('claude-opus-5-5');
    expect('thinking' in params).toBe(false);
  });
});

describe('classifyPrompt response parsing', () => {
  // Measured against Haiku 4.5 on the no-output_config path: 3 of 4 responses
  // came back fence-wrapped despite the prompt saying not to. Fence tolerance
  // is what makes the Bedrock path work, not a defensive extra.
  it('parses a fence-wrapped response, as the prompt-only path produces', async () => {
    create.mockResolvedValue({
      model: 'test-model',
      usage: {},
      stop_reason: 'end_turn',
      content: [
        { type: 'text', text: '```json\n{"reason":"r","mode":"dashboard","title":"ARR"}\n```' },
      ],
    });
    const { result } = await classifyWith(BEDROCK);
    expect(result.ok).toBe(true);
    if (result.ok) {
      expect(result.mode).toBe('dashboard');
      expect(result.title).toBe('ARR');
    }
  });

  it('reports prose as unparseable rather than scoring it as a chat verdict', async () => {
    create.mockResolvedValue({
      model: 'test-model',
      usage: {},
      stop_reason: 'end_turn',
      content: [{ type: 'text', text: 'This looks like a chat prompt to me.' }],
    });
    const { result } = await classifyWith(BEDROCK);
    expect(result.ok).toBe(false);
    if (!result.ok) expect(result.failure).toBe('unparseable');
  });
});
