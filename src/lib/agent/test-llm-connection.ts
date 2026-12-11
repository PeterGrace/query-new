import Anthropic from '@anthropic-ai/sdk';
import type { LlmSection } from '@/lib/org-config/schema';
import { buildAnthropicClient, endpointFor, resolveLlmProviderConfig, resolveModelId, thinkingOffFor, type LlmProviderConfig } from './provider-config';

// "Test" on Settings → Admin → LLM: one tiny request to the default model of
// submitted, unsaved settings, through the same client a run would build, and
// a plain verdict. Never echoes provider error bodies, and the endpoint is
// shown as its host alone (a base URL may carry credentials in its userinfo).

export type LlmTestOutcome = 'ok' | 'auth_failed' | 'model_not_found' | 'timeout' | 'unreachable' | 'config' | 'error';

export interface LlmTestResult {
  ok: boolean;
  outcome: LlmTestOutcome;
  message: string;
  /** The model id sent (after Bedrock's prefix or substitution). */
  model: string;
  /** Host the request went to. */
  endpoint: string;
}

export const LLM_TEST_TIMEOUT_MS = 20_000;

const BOLT_TOKEN_HINT =
  'Bolt takes an API token with the inference scope, valid for 30 days: mint one in Bolt under Settings → General → API tokens and save it to that secret.';

function hostOf(baseURL: string | undefined): string {
  try {
    return new URL(baseURL ?? 'https://api.anthropic.com').host;
  } catch {
    return '(invalid base URL)';
  }
}

/**
 * Tests `llm` (a validated section): one request to its default model, and one
 * to the first listed model of every other provider it sets up, so each
 * endpoint and key is tried. `secret:` refs are `orgId`'s. The result is the
 * first failure, or a success naming every endpoint that answered.
 */
export async function testLlmConnection(orgId: string, llm: LlmSection): Promise<LlmTestResult> {
  const config = resolveLlmProviderConfig(llm, orgId);
  const testModels = [config.defaultModel];
  const tested = new Set([endpointFor(config.defaultModel, config).endpointId]);
  for (const m of config.models) {
    const endpointId = endpointFor(m.id, config).endpointId;
    if (!tested.has(endpointId)) {
      tested.add(endpointId);
      testModels.push(m.id);
    }
  }
  const results: LlmTestResult[] = [];
  for (const modelId of testModels) {
    const result = await testModel(config, modelId);
    if (!result.ok) return result;
    results.push(result);
  }
  return results.length === 1 ? results[0] : { ...results[0], message: results.map((r) => r.message).join(' ') };
}

/** One request to `modelId` (a catalog id) on the provider that serves it, through the client a call would build. */
async function testModel(config: LlmProviderConfig, modelId: string): Promise<LlmTestResult> {
  const model = resolveModelId(modelId, config);
  const view = endpointFor(modelId, config);
  const endpoint = hostOf(view.baseURL);
  const bolt = view.provider === 'bolt';
  const result = (outcome: LlmTestOutcome, message: string): LlmTestResult => ({ ok: outcome === 'ok', outcome, message, model, endpoint });

  let client: Anthropic;
  try {
    // No fallbacks: the test is of this model's own provider.
    client = await buildAnthropicClient({ ...config, models: config.models.map((m) => (m.id === modelId ? { ...m, fallbacks: [] } : m)) }, { timeout: LLM_TEST_TIMEOUT_MS, maxRetries: 0 }, modelId);
  } catch (err) {
    // A setting the client refuses (missing secret, profile/endpoint mismatch,
    // Fable on Bedrock without a project): these messages name refs, never values.
    return result('config', (err as Error).message);
  }

  try {
    await client.messages.create({
      model,
      max_tokens: 16,
      messages: [{ role: 'user', content: 'Reply with OK.' }],
      ...thinkingOffFor(model),
    });
    return result('ok', `${endpoint} answered with ${model}.`);
  } catch (err) {
    if (err instanceof Anthropic.APIConnectionTimeoutError) {
      return result('timeout', `No answer from ${endpoint} within ${LLM_TEST_TIMEOUT_MS / 1000} seconds.`);
    }
    if (err instanceof Anthropic.APIConnectionError) {
      return result('unreachable', `Couldn't reach ${endpoint}. Check the base URL and region.`);
    }
    if (err instanceof Anthropic.AuthenticationError || err instanceof Anthropic.PermissionDeniedError) {
      return result('auth_failed', `${endpoint} rejected the API key from ${view.apiKeyRef} (${err.status}).${bolt ? ` ${BOLT_TOKEN_HINT}` : ''}`);
    }
    // Bolt has no inference API in production builds (404), and none at all on
    // a deployment without the route (405 from the page it falls through to).
    if (bolt && err instanceof Anthropic.APIError && (err.status === 404 || err.status === 405)) {
      return result(
        'unreachable',
        `${endpoint} has no inference API (${err.status}). Bolt serves it on staging and local deployments only for now; set the base URL to one through the org config import.`,
      );
    }
    // Bedrock answers an unknown model id with a 400 rather than a 404.
    // Bolt names its tier aliases in the 400.
    // A 400 that names the model for another reason ("Unsupported parameter:
    // 'max_tokens' is not supported with this model") is no unknown model.
    if (err instanceof Anthropic.NotFoundError || (err instanceof Anthropic.BadRequestError && /model/i.test(err.message) && !/unsupported[ _]parameter/i.test(err.message))) {
      return result('model_not_found', `${endpoint} doesn't serve ${model} (${err.status}). Check the model and provider settings.`);
    }
    if (err instanceof Anthropic.APIError) {
      return result('error', `${endpoint} answered ${err.status ?? 'with an error'}. Check the provider settings or contact its operator.`);
    }
    console.error('[llm-test] unexpected error:', err);
    return result('error', 'The test failed unexpectedly. See the server log.');
  }
}
