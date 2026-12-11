import { describe, it, expect } from 'vitest';
import { parseVerdict } from './routing-judge';

const usage = { input: 0, output: 0 };
describe('parseVerdict (routing judge)', () => {
  it('maps each verdict to its score', () => {
    expect(parseVerdict('{"verdict":"correct","rationale":"r"}', usage).score).toBe(1);
    expect(parseVerdict('{"verdict":"partial","rationale":"r"}', usage).score).toBe(0.6);
    expect(parseVerdict('{"verdict":"incorrect","rationale":"r"}', usage).score).toBe(0);
  });
  it('scores unparseable or unknown verdicts as incorrect rather than passing them', () => {
    expect(parseVerdict('looks fine', usage).score).toBe(0);
    expect(parseVerdict('{"verdict":"great"}', usage).verdict).toBe('incorrect');
  });
  it('recovers the verdict when Haiku 5.5 closes the object with a stray `,"`', () => {
    // Verbatim reply from a replay of table-routing-070@dashboard.
    const r = parseVerdict(
      '{"verdict":"correct","rationale":"The agent queried fact_support_engaged_accounts_daily, which is the primary expected marts table and the only required table, reached via a real query.","}',
      usage,
    );
    expect(r.verdict).toBe('correct');
    expect(r.score).toBe(1);
    expect(r.rationale).toMatch(/^The agent queried fact_support_engaged_accounts_daily/);
  });
  it('recovers the verdict from an unescaped quote in the rationale', () => {
    expect(parseVerdict('{"verdict":"partial","rationale":"read the "int_" model"}', usage).verdict).toBe('partial');
  });
  it('tolerates prose around the JSON', () => {
    expect(parseVerdict('Sure:\n{"verdict":"partial","rationale":"x"}', usage).verdict).toBe('partial');
  });
});
