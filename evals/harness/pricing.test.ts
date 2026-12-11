import { describe, it, expect } from 'vitest';
import { callCostUsd, normalizeModelId } from './pricing';

describe('normalizeModelId', () => {
  it('strips Bedrock prefixes and version suffixes', () => {
    expect(normalizeModelId('claude-opus-5-5')).toBe('claude-opus-5-5');
    expect(normalizeModelId('anthropic.claude-opus-5-5')).toBe('claude-opus-5-5');
    expect(normalizeModelId('us.anthropic.claude-haiku-5-5-v1:0')).toBe('claude-haiku-5-5');
  });

  it('strips a dated snapshot, alone or inside a Bedrock id', () => {
    expect(normalizeModelId('claude-haiku-4-5-20251001')).toBe('claude-haiku-4-5');
    expect(normalizeModelId('us.anthropic.claude-haiku-4-5-20251001-v1:0')).toBe('claude-haiku-4-5');
  });
});

describe('callCostUsd', () => {
  it('prices each token kind at its own rate', () => {
    // Opus 5.5: $4 in, $20 out, $5 cache write, $0.20 cache read per MTok.
    const cost = callCostUsd({
      model: 'claude-opus-5-5',
      source: 'main',
      input: 1_000_000,
      output: 100_000,
      cacheWrite: 200_000,
      cacheRead: 2_000_000,
    });
    expect(cost).toBeCloseTo(4 + 2 + 1 + 0.4);
  });

  it('prices the default fast model, Haiku 4.5, as the API reports it', () => {
    // $1 in, $5 out per MTok.
    const call = { source: 'main' as const, input: 1_000_000, output: 100_000, cacheWrite: 0, cacheRead: 0 };
    expect(callCostUsd({ ...call, model: 'claude-haiku-4-5-20251001' })).toBeCloseTo(1.5);
    expect(callCostUsd({ ...call, model: 'us.anthropic.claude-haiku-4-5-20251001-v1:0' })).toBeCloseTo(1.5);
  });

  it('returns null for a model with no price', () => {
    expect(callCostUsd({ model: 'claude-unknown-9', source: 'main', input: 1, output: 1, cacheWrite: 0, cacheRead: 0 })).toBeNull();
  });
});
