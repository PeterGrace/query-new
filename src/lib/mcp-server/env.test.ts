import { afterEach, describe, expect, it, vi } from 'vitest';

import { analysisTimeoutMs, positiveIntEnv } from './env';

const NAME = 'MCP_TEST_KNOB';

afterEach(() => {
  delete process.env[NAME];
  delete process.env.MCP_ANALYSIS_TIMEOUT_MS;
  vi.restoreAllMocks();
});

describe('positiveIntEnv', () => {
  it('reads a valid value', () => {
    process.env[NAME] = '42';
    expect(positiveIntEnv(NAME, 20)).toBe(42);
  });

  it('falls back when unset or blank', () => {
    expect(positiveIntEnv(NAME, 20)).toBe(20);
    process.env[NAME] = '   ';
    expect(positiveIntEnv(NAME, 20)).toBe(20);
  });

  // Each of these parses to a number that would disable the limit it configures.
  it.each(['nonsense', '0', '-5', 'NaN', '1.5', 'Infinity'])(
    'falls back on %s rather than disabling the limit',
    (value) => {
      vi.spyOn(console, 'warn').mockImplementation(() => {});
      process.env[NAME] = value;
      expect(positiveIntEnv(NAME, 20)).toBe(20);
    },
  );

  it('warns once about a rejected value, naming it', () => {
    const warn = vi.spyOn(console, 'warn').mockImplementation(() => {});
    process.env[NAME] = '0';
    positiveIntEnv(NAME, 20);
    expect(warn).toHaveBeenCalledTimes(1);
    expect(warn.mock.calls[0][0]).toContain(NAME);
  });
});

describe('analysisTimeoutMs', () => {
  // The default has to stay under Claude Code's 60s first-byte timer, because
  // that is what lets the setup instructions be a plain `claude mcp add` with
  // no `timeout` field. Raising it past that reintroduces the client-side
  // abort this deadline exists to avoid.
  it('defaults under the 60s first-byte timer', () => {
    expect(analysisTimeoutMs()).toBe(30_000);
    expect(analysisTimeoutMs()).toBeLessThan(60_000);
  });

  it('still honours an explicit override', () => {
    process.env.MCP_ANALYSIS_TIMEOUT_MS = '600000';
    expect(analysisTimeoutMs()).toBe(600_000);
  });
});
