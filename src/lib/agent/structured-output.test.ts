import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { SINGLE_ORG_ID } from '@/lib/db/schema';

// Same harness as provider-config.test.ts: each scenario sets a controlled env and
// binds the helpers to the provider config it resolves to (the env fallback).
const PROVIDER_VARS = ['LLM_PROVIDER', 'AWS_BEARER_TOKEN_BEDROCK', 'ANTHROPIC_API_KEY'] as const;

let savedEnv: Record<string, string | undefined>;

beforeEach(() => {
  savedEnv = {};
  for (const k of PROVIDER_VARS) savedEnv[k] = process.env[k];
});

afterEach(() => {
  for (const k of PROVIDER_VARS) {
    if (savedEnv[k] === undefined) delete process.env[k];
    else process.env[k] = savedEnv[k];
  }
  vi.resetModules();
});

async function loadWith(overrides: Partial<Record<(typeof PROVIDER_VARS)[number], string>>) {
  for (const k of PROVIDER_VARS) delete process.env[k];
  Object.assign(process.env, overrides);
  vi.resetModules();
  const m = await import('./structured-output');
  const llm = (await import('./provider-config')).resolveLlmProviderConfig(undefined, SINGLE_ORG_ID);
  return {
    ...m,
    outputConfigFor: (schema: Parameters<typeof m.outputConfigFor>[0]) => m.outputConfigFor(schema, llm),
    jsonOnlyRule: (shape: string) => m.jsonOnlyRule(shape, llm),
  };
}

const DIRECT = { ANTHROPIC_API_KEY: 'sk-ant-test' } as const;
const BEDROCK = { LLM_PROVIDER: 'bedrock', AWS_BEARER_TOKEN_BEDROCK: 'bedrock-test' } as const;

const SCHEMA = {
  type: 'object',
  properties: { mode: { type: 'string' } },
  required: ['mode'],
  additionalProperties: false,
};

describe('outputConfigFor', () => {
  it('sends the json_schema format on the direct Anthropic API', async () => {
    const { outputConfigFor } = await loadWith(DIRECT);
    expect(outputConfigFor(SCHEMA)).toEqual({
      output_config: { format: { type: 'json_schema', schema: SCHEMA } },
    });
  });

  // The regression this file exists for: the Mantle gateway rejects the field
  // itself with `output_config.format: Extra inputs are not permitted`, so the
  // request must not carry it at all — an empty object, not `{output_config:
  // undefined}`, since the latter still serializes the key on some paths.
  it('omits output_config entirely on Bedrock', async () => {
    const { outputConfigFor } = await loadWith(BEDROCK);
    const config = outputConfigFor(SCHEMA);
    expect(config).toEqual({});
    expect('output_config' in config).toBe(false);
  });
});

describe('jsonOnlyRule', () => {
  it('adds nothing on the direct API, where the schema does the work', async () => {
    const { jsonOnlyRule } = await loadWith(DIRECT);
    expect(jsonOnlyRule('{"mode":"chat"}')).toBe('');
  });

  it('states the rule and echoes the shape on Bedrock', async () => {
    const { jsonOnlyRule } = await loadWith(BEDROCK);
    const rule = jsonOnlyRule('{"mode":"chat"}');
    expect(rule).toContain('exactly one JSON object');
    expect(rule).toContain('no markdown code fences');
    expect(rule).toContain('{"mode":"chat"}');
  });
});

describe('parseJsonObject', () => {
  it('parses a bare object, as the schema path produces', async () => {
    const { parseJsonObject } = await loadWith(DIRECT);
    expect(parseJsonObject('{"mode":"chat"}')).toEqual({ mode: 'chat' });
  });

  it('strips markdown fences, which the prompt-only path can still produce', async () => {
    const { parseJsonObject } = await loadWith(BEDROCK);
    expect(parseJsonObject('```json\n{"mode":"chat"}\n```')).toEqual({ mode: 'chat' });
    expect(parseJsonObject('```\n{"mode":"chat"}\n```')).toEqual({ mode: 'chat' });
    expect(parseJsonObject('  \n {"mode":"chat"}  \n')).toEqual({ mode: 'chat' });
  });

  it('returns null rather than throwing on unusable output', async () => {
    const { parseJsonObject } = await loadWith(BEDROCK);
    expect(parseJsonObject('')).toBeNull();
    expect(parseJsonObject('   ')).toBeNull();
    expect(parseJsonObject('Sure! Here is the classification:')).toBeNull();
    expect(parseJsonObject('{"mode":"chat"')).toBeNull(); // truncated
  });

  // A bare scalar is valid JSON but not a result object; callers destructure
  // the return, so it has to be rejected rather than passed through.
  it('rejects valid JSON that is not an object', async () => {
    const { parseJsonObject } = await loadWith(BEDROCK);
    expect(parseJsonObject('"chat"')).toBeNull();
    expect(parseJsonObject('42')).toBeNull();
    expect(parseJsonObject('null')).toBeNull();
  });
});
