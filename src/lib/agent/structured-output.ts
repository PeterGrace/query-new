import type Anthropic from '@anthropic-ai/sdk';
import { supportsStructuredOutputs, type LlmProviderConfig } from './provider-config';

/**
 * JSON-shaped aux calls that must work on both providers.
 *
 * Structured outputs (`output_config.format`) is the right way to get JSON back
 * and it is what the direct Anthropic API serves. The Bedrock Mantle gateway
 * rejects the field outright — see {@link supportsStructuredOutputs} — and
 * production runs on Bedrock, so every caller needs a prompt-driven
 * fallback that is just as load-bearing as the schema path, not a degraded
 * afterthought.
 *
 * The two helpers here are meant to be used together: whatever
 * {@link outputConfigFor} omits from the request, {@link jsonOnlyRule} has to
 * put back into the prompt, and {@link parseJsonObject} has to tolerate on the
 * way out.
 */

/**
 * The `output_config` fragment for a request, or nothing when the provider
 * can't take it. Spread into the `messages.create` params. Pass the call's
 * catalog `modelId`: it is decided for the providers of that model's whole
 * failover chain (see {@link supportsStructuredOutputs}).
 */
export function outputConfigFor(
  schema: Anthropic.JSONOutputFormat['schema'],
  llm: LlmProviderConfig,
  modelId?: string,
): { output_config?: Anthropic.OutputConfig } {
  if (!supportsStructuredOutputs(llm, modelId)) return {};
  return { output_config: { format: { type: 'json_schema', schema } } };
}

/**
 * Prose format rule to append to a system prompt when the schema can't be
 * enforced by the API. Empty string when it can, so the prompt stays clean on
 * the direct API and callers can append unconditionally.
 *
 * `shape` should be a literal example of the expected object — models follow a
 * concrete example far more reliably than a description of one.
 */
export function jsonOnlyRule(shape: string, llm: LlmProviderConfig, modelId?: string): string {
  if (supportsStructuredOutputs(llm, modelId)) return '';
  return `

## Response format (required)

Respond with exactly one JSON object and nothing else. No prose before or after
it, no explanation, no markdown code fences. It must match this shape:

${shape}`;
}

/**
 * Strip markdown fences and surrounding whitespace from a model response, then
 * parse it as a JSON object. Returns null rather than throwing — every caller
 * here treats an unparseable response as "no result", not as an error.
 *
 * Fence stripping is a no-op on a schema-enforced response, so this is safe to
 * use on both paths rather than branching at the parse site.
 */
export function parseJsonObject<T = unknown>(raw: string): T | null {
  const text = raw
    .trim()
    .replace(/^```\w*\s*/, '')
    .replace(/\s*```$/, '')
    .trim();
  if (!text) return null;
  try {
    const parsed = JSON.parse(text);
    return parsed && typeof parsed === 'object' ? (parsed as T) : null;
  } catch {
    return null;
  }
}
