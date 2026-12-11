import { servedModelId } from '@/lib/agent/provider-config';

// Anthropic API list prices, USD per million tokens (from the Claude API
// reference, 2026-10-15). Production runs on Bedrock, which bills Claude at its
// own rates, so the dashboard labels these figures as estimates. Cache writes
// are the 5-minute TTL rate (1.25x input): the agent sets no `ttl: "1h"`.
// Haiku 5.5 doubles past 100K-token prompts; only the lower tier is modelled.
//
// A model missing here is reported as unpriced rather than guessed at — add it
// from the published price list when a new model ships.
export const MODEL_PRICES_PER_MTOK: Record<string, { input: number; output: number; cacheWrite: number; cacheRead: number }> = {
  'claude-fable-5-1': { input: 10, output: 50, cacheWrite: 12.5, cacheRead: 0.25 },
  'claude-fable-5': { input: 10, output: 50, cacheWrite: 12.5, cacheRead: 1 },
  'claude-opus-5-5': { input: 4, output: 20, cacheWrite: 5, cacheRead: 0.2 },
  'claude-opus-5': { input: 5, output: 25, cacheWrite: 6.25, cacheRead: 0.5 },
  'claude-opus-4-8': { input: 5, output: 25, cacheWrite: 6.25, cacheRead: 0.5 },
  'claude-opus-4-7': { input: 5, output: 25, cacheWrite: 6.25, cacheRead: 0.5 },
  'claude-opus-4-6': { input: 5, output: 25, cacheWrite: 6.25, cacheRead: 0.5 },
  'claude-sonnet-5-5': { input: 2, output: 10, cacheWrite: 2.5, cacheRead: 0.2 },
  'claude-sonnet-5': { input: 2, output: 10, cacheWrite: 2.5, cacheRead: 0.2 },
  'claude-sonnet-4-6': { input: 3, output: 15, cacheWrite: 3.75, cacheRead: 0.3 },
  'claude-haiku-5-5': { input: 0.1, output: 0.5, cacheWrite: 0.125, cacheRead: 0.01 },
  'claude-haiku-4-5': { input: 1, output: 5, cacheWrite: 1.25, cacheRead: 0.1 },
};

export interface TokenCounts {
  input: number;
  output: number;
  cacheWrite: number;
  cacheRead: number;
}

/** USD cost split by token kind; `total` is their sum. */
export interface SpendBreakdown extends TokenCounts {
  total: number;
}

export const ZERO_SPEND: SpendBreakdown = { input: 0, output: 0, cacheWrite: 0, cacheRead: 0, total: 0 };

/**
 * Price one model's token counts, or null when the model has no list price.
 * `model` is the id recorded in claude_calls; it is mapped to the model that
 * served it (see servedModelId) before lookup. `bedrock`: whether Bedrock served it.
 */
export function priceTokens(model: string, tokens: TokenCounts, bedrock: boolean): SpendBreakdown | null {
  const price = MODEL_PRICES_PER_MTOK[servedModelId(model, bedrock)];
  if (!price) return null;
  const input = (tokens.input * price.input) / 1_000_000;
  const output = (tokens.output * price.output) / 1_000_000;
  const cacheWrite = (tokens.cacheWrite * price.cacheWrite) / 1_000_000;
  const cacheRead = (tokens.cacheRead * price.cacheRead) / 1_000_000;
  return { input, output, cacheWrite, cacheRead, total: input + output + cacheWrite + cacheRead };
}

export function addSpend(a: SpendBreakdown, b: SpendBreakdown): SpendBreakdown {
  return {
    input: a.input + b.input,
    output: a.output + b.output,
    cacheWrite: a.cacheWrite + b.cacheWrite,
    cacheRead: a.cacheRead + b.cacheRead,
    total: a.total + b.total,
  };
}
