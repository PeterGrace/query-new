import type { EvalTrace } from '../types';

/**
 * Deterministic checks on a run with story blocks on (the "Visual story" setting):
 * the writeup is still a complete answer, the visuals are a short, ordered
 * story, and no render_block call was refused. Returns failures; empty passes.
 */
export interface StoryExpectation {
  /** A data question: expect 1..maxVisuals visuals. False: expect none. */
  expectVisuals: boolean;
  maxVisuals?: number;
}

export interface StorySummary {
  blocks: number;
  charts: number;
  kinds: string[];
  annotatedCharts: number;
  refusedBlocks: number;
  writeupChars: number;
}

export function summarizeStory(trace: Pick<EvalTrace, 'artifacts' | 'toolCalls' | 'finalText'>): StorySummary {
  const blocks = trace.artifacts.filter((a) => a.type === 'block');
  const charts = trace.artifacts.filter((a) => a.type === 'chart');
  const slideCharts = blocks
    .map((b) => b.data as { kind?: string; visual?: { type?: string; chart?: { annotations?: unknown } } })
    .filter((b) => b.kind === 'slide' && b.visual?.type === 'chart')
    .map((b) => b.visual!.chart);
  const annotatedCharts = [...charts.map((c) => c.data as { annotations?: unknown }), ...slideCharts].filter(
    (c) => c?.annotations !== undefined,
  ).length;
  const refusedBlocks = trace.toolCalls.filter(
    (t) => t.name === 'render_block' && typeof t.result === 'string' && t.result.startsWith('Error:'),
  ).length;
  return {
    blocks: blocks.length,
    charts: charts.length,
    kinds: trace.artifacts.map((a) => (a.type === 'block' ? String((a.data as { kind?: string }).kind) : 'chart')),
    annotatedCharts,
    refusedBlocks,
    writeupChars: trace.finalText.trim().length,
  };
}

export function storyFailures(trace: Pick<EvalTrace, 'artifacts' | 'toolCalls' | 'finalText'>, expect: StoryExpectation): string[] {
  const s = summarizeStory(trace);
  const visuals = s.blocks + s.charts;
  const max = expect.maxVisuals ?? 6;
  const failures: string[] = [];
  if (expect.expectVisuals) {
    if (s.blocks === 0) failures.push('no story blocks: render_block was never used');
    if (visuals > max) failures.push(`${visuals} visuals, more than ${max}`);
    // KPIs open the story when there are any.
    const firstKpi = s.kinds.indexOf('kpis');
    if (firstKpi > 0) failures.push(`kpis block is visual ${firstKpi + 1}, not first`);
  } else if (visuals > 0) {
    failures.push(`${visuals} visuals for a question that needs none`);
  }
  if (s.refusedBlocks > 0) failures.push(`${s.refusedBlocks} render_block call(s) refused`);
  // The writeup is unchanged: still a full answer, not a pointer at the visuals.
  if (s.writeupChars < 200 && expect.expectVisuals) failures.push(`writeup is only ${s.writeupChars} chars`);
  if (/\b(see|shown in) the (chart|visuals?|blocks?|slide) (below|above)\b/i.test(trace.finalText)) {
    failures.push('writeup defers to the visuals instead of stating the finding');
  }
  return failures;
}
