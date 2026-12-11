import { describe, it, expect, vi } from 'vitest';

const rows = vi.hoisted(() => ({ n: 0 }));
vi.mock('../snowflake', () => ({
  runReferenceQuery: async () => Array.from({ length: rows.n }, (_, i) => ({ I: i })),
}));

import { columnTotals, confirmAnswerVerdict, executeReferenceSql, MAX_REFERENCE_ROWS, parseAnswerVerdict } from './answer-check';

const usage = { input: 0, output: 0 };
describe('parseAnswerVerdict', () => {
  it('maps each verdict to its score', () => {
    expect(parseAnswerVerdict('{"verdict":"correct","rationale":"r"}', usage).score).toBe(1);
    expect(parseAnswerVerdict('{"verdict":"partial","rationale":"r"}', usage).score).toBe(0.5);
    expect(parseAnswerVerdict('{"verdict":"incorrect","rationale":"r"}', usage).score).toBe(0);
  });
  it('scores unparseable or unknown verdicts as incorrect rather than passing them', () => {
    expect(parseAnswerVerdict('looks fine', usage).score).toBe(0);
    expect(parseAnswerVerdict('{"verdict":"great"}', usage).verdict).toBe('incorrect');
  });
  it('recovers the verdict from invalid JSON, such as an unescaped quote in the rationale', () => {
    const r = parseAnswerVerdict('{"verdict":"partial","rationale":"the "deployment_error" row matches"}', usage);
    expect(r.verdict).toBe('partial');
    expect(r.score).toBe(0.5);
  });
  it('tolerates prose around the JSON', () => {
    expect(parseAnswerVerdict('Sure:\n{"verdict":"partial","rationale":"x"}', usage).verdict).toBe('partial');
  });
});

describe('executeReferenceSql', () => {
  const conn = {} as never;
  it('keeps a realistic reference result whole (37 rows was cut at the old limit of 25)', async () => {
    rows.n = 37;
    const r = await executeReferenceSql(conn, 'select 1');
    expect(r?.rows).toHaveLength(37);
    expect(r?.truncated).toBe(false);
    expect(r?.rowCount).toBe(37);
    expect(r?.totals).toEqual({ I: 666 }); // 0+1+...+36
  });
  it('truncates only past the cap and says so', async () => {
    rows.n = MAX_REFERENCE_ROWS + 500;
    const r = await executeReferenceSql(conn, 'select 1');
    expect(r?.rows).toHaveLength(MAX_REFERENCE_ROWS);
    expect(r?.truncated).toBe(true);
    expect(r?.rowCount).toBe(MAX_REFERENCE_ROWS + 500); // totals cover all rows, not just the 1000 shown
  });
  it('returns null without a Snowflake connection', async () => {
    expect(await executeReferenceSql(null, 'select 1')).toBeNull();
  });
});

describe('columnTotals', () => {
  it('sums numeric columns exactly, skipping nulls (a null is not zero spend)', () => {
    expect(columnTotals([{ c: 'a', spend: 10.1, n: 1 }, { c: 'b', spend: null, n: 2 }, { c: 'c', spend: 20.2, n: 3 }])).toEqual({
      spend: 30.3,
      n: 6,
    });
  });
  it('leaves out columns that are not numeric in every row', () => {
    expect(columnTotals([{ d: '2026-10-01', v: 1 }, { d: '2026-10-02', v: 2 }])).toEqual({ v: 3 });
    expect(columnTotals([{ x: 1 }, { x: 'oops' }])).toEqual({});
  });
  it('does not total columns that cannot be added across rows (distinct counts, rates, averages, unit costs)', () => {
    expect(
      columnTotals([
        { c: 'a', distinct_users: 5, ctr: 1.2, cac_usd: 10, avg_turns: 3, spend: 1 },
        { c: 'b', distinct_users: 5, ctr: 1.4, cac_usd: 12, avg_turns: 4, spend: 2 },
      ]),
    ).toEqual({ spend: 3 });
  });
  it('totals nothing for a single row, where the row already is the answer', () => {
    expect(columnTotals([{ v: 5 }])).toEqual({});
  });
});

describe('confirmAnswerVerdict', () => {
  const v = (verdict: 'correct' | 'partial' | 'incorrect') => ({
    verdict,
    score: { correct: 1, partial: 0.5, incorrect: 0 }[verdict],
    rationale: verdict,
    usage: { input: 10, output: 1 },
  });
  const judgeReturning = (...seq: ('correct' | 'partial' | 'incorrect')[]) => {
    let i = 0;
    return async () => v(seq[i++]);
  };

  it('accepts a correct verdict with a single call', async () => {
    const r = await confirmAnswerVerdict(judgeReturning('correct', 'partial', 'partial'));
    expect(r.verdict).toBe('correct');
    expect(r.votes).toEqual(['correct']);
    expect(r.usage).toEqual({ input: 10, output: 1 });
  });

  it('overturns a lone partial when the re-asks say correct', async () => {
    const r = await confirmAnswerVerdict(judgeReturning('partial', 'correct', 'correct'));
    expect(r.verdict).toBe('correct');
    expect(r.score).toBe(1);
    expect(r.votes).toEqual(['partial', 'correct', 'correct']);
    expect(r.usage).toEqual({ input: 30, output: 3 });
  });

  it('keeps a partial the majority agrees with', async () => {
    const r = await confirmAnswerVerdict(judgeReturning('partial', 'correct', 'partial'));
    expect(r.verdict).toBe('partial');
    expect(r.score).toBe(0.5);
  });

  it('settles a three-way split on partial', async () => {
    const r = await confirmAnswerVerdict(judgeReturning('incorrect', 'correct', 'partial'));
    expect(r.verdict).toBe('partial');
  });

  it('makes no extra calls when extraVotes is 0', async () => {
    const r = await confirmAnswerVerdict(judgeReturning('incorrect', 'correct', 'correct'), 0);
    expect(r.verdict).toBe('incorrect');
    expect(r.votes).toHaveLength(1);
  });
});
