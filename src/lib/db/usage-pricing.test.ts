import { describe, it, expect } from 'vitest';
import { addSpend, priceTokens, ZERO_SPEND } from './usage-pricing';

describe('priceTokens', () => {
  it('prices each token kind at its own per-million rate', () => {
    // Opus 5.5: $4 in, $20 out, $5 cache write, $0.20 cache read.
    const spend = priceTokens(
      'claude-opus-5-5',
      { input: 1_000_000, output: 100_000, cacheWrite: 200_000, cacheRead: 2_000_000 },
      false,
    )!;
    expect(spend.input).toBeCloseTo(4);
    expect(spend.output).toBeCloseTo(2);
    expect(spend.cacheWrite).toBeCloseTo(1);
    expect(spend.cacheRead).toBeCloseTo(0.4);
    expect(spend.total).toBeCloseTo(7.4);
  });

  it('accepts dated and Bedrock-prefixed ids', () => {
    const tokens = { input: 1_000_000, output: 0, cacheWrite: 0, cacheRead: 0 };
    expect(priceTokens('claude-haiku-4-5-20251001', tokens, false)!.total).toBeCloseTo(1);
    expect(priceTokens('global.anthropic.claude-haiku-4-5-20251001-v1:0', tokens, true)!.total).toBeCloseTo(1);
  });

  it('prices a Bedrock substitution as the model that served it', () => {
    const tokens = { input: 1_000_000, output: 0, cacheWrite: 0, cacheRead: 0 };
    // Recorded as Sonnet 4.6 ($3), served on Bedrock as Opus 4.8 ($5).
    expect(priceTokens('claude-sonnet-4-6', tokens, false)!.total).toBeCloseTo(3);
    expect(priceTokens('claude-sonnet-4-6', tokens, true)!.total).toBeCloseTo(5);
  });

  it('returns null for a model with no list price', () => {
    expect(priceTokens('claude-unknown-9', { input: 1, output: 1, cacheWrite: 0, cacheRead: 0 }, false)).toBeNull();
  });
});

describe('addSpend', () => {
  it('adds field by field', () => {
    const a = { input: 1, output: 2, cacheWrite: 3, cacheRead: 4, total: 10 };
    expect(addSpend(a, a)).toEqual({ input: 2, output: 4, cacheWrite: 6, cacheRead: 8, total: 20 });
    expect(addSpend(ZERO_SPEND, a)).toEqual(a);
  });
});
