import type { ModelCallUsage } from './types';

/**
 * Anthropic API list prices, USD per million tokens (cached from the Claude API
 * reference on 2026-10-15). Evals call the direct API, so these are the rates an
 * eval run actually pays; production runs on Bedrock, which prices separately, so
 * treat the dollars as a relative measure there, not a bill.
 *
 * Cache writes are priced at the 5-minute TTL (1.25x input): the app sets no
 * `ttl: "1h"`. Haiku 5.5 doubles past 100K-token prompts; no eval prompt gets
 * near that, so only the lower tier is modelled.
 */
export const MODEL_PRICES: Record<string, { input: number; output: number; cacheWrite: number; cacheRead: number }> = {
  'claude-fable-5-1': { input: 10, output: 50, cacheWrite: 12.5, cacheRead: 0.25 },
  'claude-opus-5-5': { input: 4, output: 20, cacheWrite: 5, cacheRead: 0.2 },
  'claude-sonnet-5-5': { input: 2, output: 10, cacheWrite: 2.5, cacheRead: 0.2 },
  'claude-haiku-5-5': { input: 0.1, output: 0.5, cacheWrite: 0.125, cacheRead: 0.01 },
  'claude-haiku-4-5': { input: 1, output: 5, cacheWrite: 1.25, cacheRead: 0.1 },
};

/**
 * Map a recorded model id onto a price-table key: drops a Bedrock `anthropic.`
 * prefix (and a cross-region `us.`/`eu.`/... before it), any `-v1:0` style
 * version suffix, and a dated snapshot (`-20251001`): calls record
 * `response.model`, which names Haiku 4.5 as `claude-haiku-4-5-20251001` on the
 * direct API and `us.anthropic.claude-haiku-4-5-20251001-v1:0` on bedrock-runtime.
 */
export function normalizeModelId(model: string): string {
  return model
    .trim()
    .toLowerCase()
    .replace(/^(?:[a-z]{2,4}\.)?anthropic\./, '')
    .replace(/-v\d+(?::\d+)?$/, '')
    .replace(/-\d{8}$/, '');
}

/** USD cost of one model call, or null when the model isn't in the price table. */
export function callCostUsd(call: ModelCallUsage): number | null {
  const p = MODEL_PRICES[normalizeModelId(call.model)];
  if (!p) return null;
  return (
    (call.input * p.input + call.output * p.output + call.cacheWrite * p.cacheWrite + call.cacheRead * p.cacheRead) /
    1_000_000
  );
}
