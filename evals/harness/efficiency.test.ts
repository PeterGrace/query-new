import { describe, it, expect } from 'vitest';
import {
  buildEfficiencyReport,
  caseEfficiency,
  compareEfficiency,
  meanEfficiency,
  percentile,
  summarizeEfficiency,
} from './efficiency';
import type { CaseEfficiency, CaseResult, EvalTrace } from './types';

function trace(over: Partial<EvalTrace> = {}): EvalTrace {
  return {
    runId: 'r',
    sessionId: 's',
    status: 'completed',
    toolCalls: [
      { name: 'get_metrics_docs', input: {} },
      { name: 'query_snowflake', input: {} },
    ],
    finalText: '',
    artifacts: [],
    tokens: { input: 0, output: 0 },
    durationMs: 60_000,
    ...over,
  };
}

function eff(over: Partial<CaseEfficiency> = {}): CaseEfficiency {
  return {
    costUsd: 0.1,
    costBySource: { main: 0.1 },
    inputTokens: 0,
    outputTokens: 0,
    cacheWriteTokens: 0,
    cacheReadTokens: 0,
    modelCalls: 4,
    toolCalls: 6,
    durationMs: 60_000,
    ...over,
  };
}

function result(id: string, mode: CaseResult['mode'], efficiency: CaseEfficiency | undefined, over: Partial<CaseResult> = {}): CaseResult {
  return {
    caseId: id,
    mode,
    weight: 1,
    passThreshold: 0.8,
    status: 'completed',
    overall: 1,
    passed: true,
    grades: [],
    toolCalls: [],
    durationMs: efficiency?.durationMs ?? 0,
    tokens: { input: 0, output: 0 },
    judgeTokens: { input: 0, output: 0 },
    efficiency,
    ...over,
  };
}

describe('caseEfficiency', () => {
  it('sums cost per source and counts calls', () => {
    const e = caseEfficiency(
      trace({
        modelCalls: [
          { model: 'claude-opus-5-5', source: 'main', input: 100_000, output: 10_000, cacheWrite: 0, cacheRead: 500_000 },
          { model: 'claude-opus-5-5', source: 'main', input: 50_000, output: 5_000, cacheWrite: 0, cacheRead: 0 },
          { model: 'claude-haiku-5-5', source: 'memory_extractor', input: 1_000_000, output: 0, cacheWrite: 0, cacheRead: 0 },
        ],
      }),
    );
    // main: (150k*4 + 15k*20 + 500k*0.2) / 1M = 0.6 + 0.3 + 0.1; memory: 1M*0.1/1M
    expect(e.costBySource.main).toBeCloseTo(1.0);
    expect(e.costBySource.memory_extractor).toBeCloseTo(0.1);
    expect(e.costUsd).toBeCloseTo(1.1);
    expect(e.modelCalls).toBe(3);
    expect(e.toolCalls).toBe(2);
    expect(e.cacheReadTokens).toBe(500_000);
    expect(e.unpricedModels).toBeUndefined();
  });

  it('leaves unpriced models out of the cost and names them', () => {
    const e = caseEfficiency(
      trace({ modelCalls: [{ model: 'mystery-model', source: 'main', input: 10, output: 10, cacheWrite: 0, cacheRead: 0 }] }),
    );
    expect(e.costUsd).toBe(0);
    expect(e.unpricedModels).toEqual(['mystery-model']);
    expect(e.modelCalls).toBe(1);
  });

  it('handles a trace without model calls', () => {
    expect(caseEfficiency(trace()).costUsd).toBe(0);
  });
});

describe('percentile', () => {
  it('uses nearest rank', () => {
    const xs = [5, 1, 4, 2, 3, 10, 9, 8, 7, 6];
    expect(percentile(xs, 50)).toBe(5);
    expect(percentile(xs, 95)).toBe(10);
    expect(percentile([], 50)).toBe(0);
  });
});

describe('summarizeEfficiency', () => {
  it('reports totals, medians, cost per pass and cache share, skipping transport failures', () => {
    const s = summarizeEfficiency([
      result('a', 'analytics', eff({ costUsd: 0.1, inputTokens: 100, cacheReadTokens: 300 })),
      result('b', 'analytics', eff({ costUsd: 0.3, durationMs: 120_000 }), { passed: false }),
      result('c', 'analytics', eff({ costUsd: 0.2, durationMs: 30_000 })),
      result('d', 'analytics', eff({ costUsd: 9 }), { infraFailure: true }),
      result('e', 'analytics', undefined),
    ]);
    expect(s.n).toBe(3);
    expect(s.totalCostUsd).toBeCloseTo(0.6);
    expect(s.medianCostUsd).toBeCloseTo(0.2);
    expect(s.costPerPassUsd).toBeCloseTo(0.3);
    expect(s.p50DurationMs).toBe(60_000);
    expect(s.p95DurationMs).toBe(120_000);
    expect(s.meanDurationMs).toBe(70_000);
    expect(s.cacheReadShare).toBeCloseTo(0.75);
  });

  it('has no cost per pass when nothing passed', () => {
    expect(summarizeEfficiency([result('a', 'analytics', eff(), { passed: false })]).costPerPassUsd).toBeNull();
  });
});

describe('buildEfficiencyReport', () => {
  it('breaks the summary down by mode', () => {
    const r = buildEfficiencyReport([
      result('a', 'analytics', eff({ costUsd: 0.1 })),
      result('a@dashboard', 'dashboard', eff({ costUsd: 0.5 })),
    ]);
    expect(r.totalCostUsd).toBeCloseTo(0.6);
    expect(r.byMode.analytics.totalCostUsd).toBeCloseTo(0.1);
    expect(r.byMode.dashboard.totalCostUsd).toBeCloseTo(0.5);
  });
});

describe('meanEfficiency', () => {
  it('averages K runs per run, including sources only some runs used', () => {
    const m = meanEfficiency([
      eff({ costUsd: 0.2, costBySource: { main: 0.2 }, durationMs: 40_000 }),
      eff({ costUsd: 0.4, costBySource: { main: 0.3, subagent: 0.1 }, durationMs: 80_000 }),
    ])!;
    expect(m.costUsd).toBeCloseTo(0.3);
    expect(m.costBySource.main).toBeCloseTo(0.25);
    expect(m.costBySource.subagent).toBeCloseTo(0.05);
    expect(m.durationMs).toBe(60_000);
    expect(meanEfficiency([])).toBeUndefined();
  });
});

describe('compareEfficiency', () => {
  const base = [
    result('cheap', 'analytics', eff({ costUsd: 0.02, durationMs: 10_000 })),
    result('pricey', 'analytics', eff({ costUsd: 0.4, durationMs: 60_000 })),
    result('old', 'analytics', undefined),
  ];

  it('flags a case only when both the relative and absolute rise clear the bar', () => {
    const flagged = compareEfficiency(
      [
        // +100% but only $0.02 / 10s more: noise on a cheap case.
        result('cheap', 'analytics', eff({ costUsd: 0.04, durationMs: 20_000 })),
        // +50% and $0.20 more; +50% and 30s slower.
        result('pricey', 'analytics', eff({ costUsd: 0.6, durationMs: 90_000 })),
        result('old', 'analytics', eff({ costUsd: 5 })),
      ],
      base,
    );
    expect(flagged.map((f) => `${f.caseId}:${f.metric}`)).toEqual(['pricey:cost', 'pricey:duration']);
    expect(flagged[0].change).toBeCloseTo(0.5);
  });

  it('skips transport failures and runs without a baseline', () => {
    expect(compareEfficiency([result('pricey', 'analytics', eff({ costUsd: 5 }), { infraFailure: true })], base)).toEqual([]);
    expect(compareEfficiency([result('pricey', 'analytics', eff({ costUsd: 5 }))], null)).toEqual([]);
  });
});
