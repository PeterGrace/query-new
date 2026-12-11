import { afterEach, describe, expect, it, vi } from 'vitest';
import { SINGLE_ORG_ID } from '@/lib/db/schema';
import { parseOrgConfigFiles } from '@/lib/org-config/loader';
import {
  allEndpoints,
  chainFor,
  endpointFor,
  isFailoverError,
  isModelAvailable,
  providerConfigIssues,
  resolveLlmProviderConfig,
  resolveModelId,
  servedByBedrock,
  supportsStructuredOutputs,
  workspaceHeadersFor,
} from './provider-config';
import Anthropic from '@anthropic-ai/sdk';

// Several providers in one org: the top-level `llm` fields are the primary,
// llm.providers[] adds more, and each model runs on the one it names.

const MIXED = `llm:
  provider: anthropic
  apiKeyRef: secret:ANTHROPIC
  providers:
    - id: bedrock-us
      provider: bedrock
      inferenceProfile: us
      apiKeyRef: secret:BEDROCK
    - id: mantle
      provider: bedrock
      apiKeyRef: secret:BEDROCK
    - id: oai
      provider: openai
      apiKeyRef: secret:OPENAI
  models:
    - id: claude-opus-5-5
      fallbacks: [opus-bedrock, gpt]
    - id: opus-bedrock
      model: claude-opus-5-5
      provider: bedrock-us
    - id: gpt
      model: gpt-6.2-sol
      provider: oai
    - id: fable-mantle
      model: claude-fable-5
      provider: mantle
      workspaceId: proj_fable
    - id: fable-unpinned
      model: claude-fable-5
      provider: mantle
  defaultModel: claude-opus-5-5
  fastModel: gpt
`;

function llmFrom(yaml: string) {
  return resolveLlmProviderConfig(parseOrgConfigFiles({ orgYaml: yaml }).org.llm, SINGLE_ORG_ID);
}

afterEach(() => {
  vi.restoreAllMocks();
});

describe('several providers', () => {
  it('sends each model to the provider it names, as the id that provider takes', () => {
    const llm = llmFrom(MIXED);
    expect(endpointFor('claude-opus-5-5', llm)).toMatchObject({ provider: 'anthropic', baseURL: 'https://api.anthropic.com', apiKeyRef: 'secret:ANTHROPIC' });
    expect(endpointFor('claude-opus-5-5', llm).endpointId).toBeUndefined();
    expect(endpointFor('opus-bedrock', llm)).toMatchObject({
      provider: 'bedrock',
      endpointId: 'bedrock-us',
      inferenceProfile: 'us',
      baseURL: 'https://bedrock-runtime.us-east-1.amazonaws.com/anthropic',
      apiKeyRef: 'secret:BEDROCK',
    });
    expect(endpointFor('gpt', llm)).toMatchObject({ provider: 'openai', endpointId: 'oai', baseURL: 'https://api.openai.com/v1' });

    // The same model through two providers: one catalog id each.
    expect(resolveModelId('claude-opus-5-5', llm)).toBe('claude-opus-5-5');
    expect(resolveModelId('opus-bedrock', llm)).toBe('us.anthropic.claude-opus-5-5');
    expect(resolveModelId('gpt', llm)).toBe('gpt-6.2-sol');
    // Outside the catalog: the primary provider, sent as given.
    expect(resolveModelId('claude-haiku-4-5', llm)).toBe('claude-haiku-4-5');
  });

  it('keeps a single-provider config exactly as before', () => {
    const llm = llmFrom('llm:\n  provider: bedrock\n  models:\n    - id: claude-opus-5-5\n  defaultModel: claude-opus-5-5\n');
    expect(llm.endpoints).toBeUndefined();
    expect(llm.models).toEqual([{ id: 'claude-opus-5-5', label: 'claude-opus-5-5', adminOnly: false, enabled: true, workspaceId: undefined, description: undefined }]);
    expect(allEndpoints(llm)).toEqual([llm]);
    expect(endpointFor('claude-opus-5-5', llm)).toBe(llm);
    expect(chainFor('claude-opus-5-5', llm)).toEqual(['claude-opus-5-5']);
  });

  it('applies each provider\'s rules to its own models: projects, availability', () => {
    const llm = llmFrom(MIXED);
    expect(workspaceHeadersFor('fable-mantle', llm)).toEqual({ 'anthropic-workspace-id': 'proj_fable' });
    expect(() => workspaceHeadersFor('fable-unpinned', llm)).toThrow(/claude-fable-5 on Bedrock requires/);
    // The primary is the direct API: no project header, whatever the catalog says.
    expect(workspaceHeadersFor('claude-opus-5-5', llm)).toEqual({});
    const entry = (id: string) => llm.models.find((m) => m.id === id)!;
    expect(isModelAvailable(entry('fable-mantle'), llm)).toBe(true);
    expect(isModelAvailable(entry('fable-unpinned'), llm)).toBe(false);
    expect(isModelAvailable(entry('gpt'), llm)).toBe(true);
  });

  it('chains a model to its servable fallbacks, in order', () => {
    const llm = llmFrom(MIXED);
    expect(chainFor('claude-opus-5-5', llm)).toEqual(['claude-opus-5-5', 'opus-bedrock', 'gpt']);
    expect(chainFor('gpt', llm)).toEqual(['gpt']);
    // A fallback its provider can't serve is left out.
    const unservable = llmFrom(MIXED.replace('fallbacks: [opus-bedrock, gpt]', 'fallbacks: [fable-unpinned, gpt]'));
    expect(chainFor('claude-opus-5-5', unservable)).toEqual(['claude-opus-5-5', 'gpt']);
  });

  it('uses structured outputs only when every provider of the chain takes them', () => {
    const llm = llmFrom(MIXED);
    // Anthropic takes them, but the chain falls back to Bedrock and OpenAI-compatible.
    expect(supportsStructuredOutputs(llm, 'claude-opus-5-5')).toBe(false);
    const alone = llmFrom(MIXED.replace('fallbacks: [opus-bedrock, gpt]', 'label: Opus'));
    expect(supportsStructuredOutputs(alone, 'claude-opus-5-5')).toBe(true);
    expect(supportsStructuredOutputs(alone, 'gpt')).toBe(false);
    // No model: the primary's, as before.
    expect(supportsStructuredOutputs(llm)).toBe(true);
  });

  it('checks every provider and names the entry at fault', () => {
    const bad = llmFrom(MIXED.replace('      provider: openai\n      apiKeyRef: secret:OPENAI', '      provider: openai\n      baseUrl: https://llm.acme.com/v1/chat/completions\n      apiKeyRef: secret:OPENAI'));
    expect(providerConfigIssues(bad)).toEqual([
      { setting: 'baseUrl', endpointId: 'oai', message: expect.stringMatching(/^llm\.providers\[oai\]\.baseUrl must NOT include the \/chat\/completions suffix/) },
    ]);
    expect(providerConfigIssues(llmFrom(MIXED))).toEqual([]);
  });

  it('prices each usage row by the provider that served its model', () => {
    const llm = llmFrom(MIXED);
    expect(servedByBedrock('us.anthropic.claude-opus-5-5', llm)).toBe(true);
    expect(servedByBedrock('claude-opus-5-5', llm)).toBe(false);
    expect(servedByBedrock('gpt-6.2-sol', llm)).toBe(false);
    expect(servedByBedrock('fable-mantle', llm)).toBe(true);
    const bedrockOnly = llmFrom('llm:\n  provider: bedrock\n  defaultModel: claude-opus-5-5\n');
    expect(servedByBedrock('claude-opus-5-5', bedrockOnly)).toBe(true);
  });

  // Review of #646: the bare-id match used to take the first entry for the model, whatever its provider.
  it("never applies another provider's entry for the same model to an id outside the catalog", () => {
    // A Bedrock alias listed first, and the same model run directly (a fast model) on the primary.
    const alias = llmFrom(`llm:
  provider: anthropic
  apiKeyRef: secret:ANTHROPIC
  providers:
    - id: bw
      provider: bedrock
      apiKeyRef: secret:BEDROCK
  models:
    - id: sonnet-bw
      model: anthropic.claude-sonnet-4-6
      provider: bw
      workspaceId: proj_bw
    - id: claude-opus-5-5
  defaultModel: claude-opus-5-5
  fastModel: claude-sonnet-4-6
`);
    expect(servedByBedrock('claude-sonnet-4-6', alias)).toBe(false);
    expect(servedByBedrock('sonnet-bw', alias)).toBe(true);

    // Bedrock primary: a direct entry's sent id was served directly; an id outside the catalog by the primary.
    const direct = llmFrom(`llm:
  provider: bedrock
  providers:
    - id: anth
      provider: anthropic
      apiKeyRef: secret:ANTHROPIC
  models:
    - id: sonnet-direct
      model: claude-sonnet-4-6
      provider: anth
  defaultModel: sonnet-direct
`);
    expect(servedByBedrock('claude-sonnet-4-6', direct)).toBe(false);
    expect(servedByBedrock('claude-haiku-4-5', direct)).toBe(true);
    // Review of #646: a primary alias for the same model doesn't claim the direct entry's unprefixed id.
    const both = llmFrom(`llm:
  provider: bedrock
  providers:
    - id: anth
      provider: anthropic
      apiKeyRef: secret:ANTHROPIC
  models:
    - id: sonnet-direct
      model: claude-sonnet-4-6
      provider: anth
    - id: sonnet-bedrock
      model: claude-sonnet-4-6
  defaultModel: sonnet-direct
`);
    expect(servedByBedrock('claude-sonnet-4-6', both)).toBe(false);
    expect(servedByBedrock('sonnet-bedrock', both)).toBe(true);
    expect(servedByBedrock('anthropic.claude-sonnet-4-6', both)).toBe(true);

    // Review of #646: a primary entry whose id is the direct entry's model is refused at save,
    // so an exact catalog id is never another entry's sent id.
    expect(() =>
      llmFrom(`llm:
  provider: bedrock
  providers:
    - id: anth
      provider: anthropic
      apiKeyRef: secret:ANTHROPIC
  models:
    - id: sonnet-direct
      model: claude-sonnet-4-6
      provider: anth
    - id: claude-sonnet-4-6
  defaultModel: sonnet-direct
`),
    ).toThrow(/"claude-sonnet-4-6" is the model llm\.models\[0\] \("sonnet-direct"\) sends/);
    // Helper calls on a Bedrock primary record the catalog id, and still price as
    // Bedrock when a direct entry sends the same model under another (here dated) id.
    const helper = llmFrom(`llm:
  provider: bedrock
  providers:
    - id: anth
      provider: anthropic
      apiKeyRef: secret:ANTHROPIC
  models:
    - id: sonnet-direct
      model: claude-sonnet-4-6-20260101
      provider: anth
    - id: claude-sonnet-4-6
  defaultModel: sonnet-direct
  fastModel: claude-sonnet-4-6
`);
    expect(servedByBedrock('claude-sonnet-4-6', helper)).toBe(true);
    expect(servedByBedrock('claude-sonnet-4-6-20260101', helper)).toBe(false);

    // Mantle primary: an id outside the catalog never gets another Mantle provider's project.
    const mantle = llmFrom(`llm:
  provider: bedrock
  providers:
    - id: mantle2
      provider: bedrock
      apiKeyRef: secret:BEDROCK
  models:
    - id: fable-2
      model: claude-fable-5
      provider: mantle2
      workspaceId: proj_other
  defaultModel: fable-2
`);
    expect(workspaceHeadersFor('fable-2', mantle)).toEqual({ 'anthropic-workspace-id': 'proj_other' });
    expect(() => workspaceHeadersFor('claude-fable-5', mantle)).toThrow(/claude-fable-5 on Bedrock requires/);
  });
});

describe('isFailoverError', () => {
  const apiError = (status: number) => Anthropic.APIError.generate(status, { error: { message: 'x' } }, 'x', new Headers());

  it('fails over when the provider is down or out of capacity, never on a bad request or an abort', () => {
    for (const status of [429, 500, 502, 503, 529]) expect(isFailoverError(apiError(status)), String(status)).toBe(true);
    expect(isFailoverError(new Anthropic.APIConnectionError({ message: 'down' }))).toBe(true);
    expect(isFailoverError(new Anthropic.APIConnectionTimeoutError())).toBe(true);
    for (const status of [400, 401, 403, 404, 413]) expect(isFailoverError(apiError(status)), String(status)).toBe(false);
    expect(isFailoverError(new Anthropic.APIUserAbortError())).toBe(false);
    expect(isFailoverError(new Error('boom'))).toBe(false);
  });
});
