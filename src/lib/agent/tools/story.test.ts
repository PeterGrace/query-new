import { describe, expect, it } from 'vitest';
import { executeRenderBlock, MAX_TABLE_ROWS, renderBlockInput, renderBlockSchema, renderedBlockText } from './story';
import { executeGenerateChart, generateChartSchema } from './charts';
import { annotationProblem } from '@/lib/story/schema';

const run = (input: unknown) => executeRenderBlock(renderBlockSchema.parse(input));

describe('render_block', () => {
  it('builds KPI tiles', () => {
    expect(
      run({ kind: 'kpis', tiles: [{ label: 'ARR', value: 12.4e6, format: 'currency', delta: { value: 3.2, unit: 'percent', label: 'vs Q2' }, sparkline: [1, 2, 3] }] }),
    ).toEqual({
      block: {
        kind: 'kpis',
        tiles: [{ label: 'ARR', value: 12.4e6, format: 'currency', delta: { value: 3.2, unit: 'percent', label: 'vs Q2' }, sparkline: [1, 2, 3] }],
      },
    });
  });

  it('takes a query result as table data and defaults the columns', () => {
    const result = run({ kind: 'table', table: { data: { columns: ['plan', 'arr'], rows: [['Pro', 1], ['Team', 2]] }, highlight_rows: [1, 9] } });
    expect(result).toEqual({
      block: {
        kind: 'table',
        table: { columns: [{ key: 'plan' }, { key: 'arr' }], rows: [{ plan: 'Pro', arr: 1 }, { plan: 'Team', arr: 2 }], highlightRows: [1] },
      },
    });
  });

  it('stores only the columns the table shows', () => {
    const result = run({
      kind: 'slide',
      headline: 'h',
      notes: ['n'],
      visual: { type: 'table', table: { data: [{ plan: 'Pro', arr: 1, customer_email: 'a@b.co' }], columns: [{ key: 'plan' }, { key: 'arr' }] } },
    });
    expect('block' in result && result.block.kind === 'slide' && result.block.visual).toEqual({
      type: 'table',
      table: { columns: [{ key: 'plan' }, { key: 'arr' }], rows: [{ plan: 'Pro', arr: 1 }] },
    });
  });

  it('refuses long tables and unknown columns with a message the model can act on', () => {
    const rows = Array.from({ length: MAX_TABLE_ROWS + 1 }, (_, i) => ({ i }));
    expect(run({ kind: 'table', table: { data: rows } })).toEqual({ error: expect.stringContaining(`at most ${MAX_TABLE_ROWS}`) });
    expect(run({ kind: 'table', table: { data: [{ a: 1 }], columns: [{ key: 'b' }] } })).toEqual({
      error: 'column "b" is not in the data (columns: a).',
    });
  });

  it('builds a slide around an annotated chart', () => {
    const result = run({
      kind: 'slide',
      headline: 'Mobile activation broke on Oct 9',
      notes: ['iOS fell 9 pts'],
      visual: {
        type: 'chart',
        data: [{ day: '2026-10-08', rate: 40 }, { day: '2026-10-09', rate: 31 }],
        chart_type: 'line',
        x_axis: 'day',
        y_axis: 'rate',
        annotations: { events: [{ x: '2026-10-09', label: 'v5.2 release' }], reference_lines: [{ y: 38, label: 'target' }] },
        takeaway: 'Fell the day of the release.',
      },
    });
    expect('block' in result && result.block.kind === 'slide' && result.block.visual).toMatchObject({
      type: 'chart',
      chart: {
        type: 'line',
        annotations: { events: [{ x: '2026-10-09', label: 'v5.2 release' }], referenceLines: [{ y: 38, label: 'target' }] },
        takeaway: 'Fell the day of the release.',
      },
    });
  });

  it('refuses a slide chart whose annotation points at a missing x value', () => {
    const result = run({
      kind: 'slide',
      headline: 'h',
      notes: ['n'],
      visual: { type: 'chart', data: [{ d: 'a', y: 1 }], chart_type: 'bar', x_axis: 'd', y_axis: 'y', annotations: { events: [{ x: 'z' }] } },
    });
    expect(result).toEqual({ error: expect.stringContaining('"z" is not a value of the "d" column') });
  });

  it('builds a slide around a two-scale combo chart, and refuses a series key outside y_axis', () => {
    const visual = { type: 'chart', data: [{ d: 'a', n: 1, r: 40 }], chart_type: 'bar', x_axis: 'd', y_axis: ['n', 'r'] };
    const series = [{ key: 'n', type: 'bar' }, { key: 'r', type: 'line', axis: 'right' }];
    const ok = run({ kind: 'slide', headline: 'h', notes: ['n'], visual: { ...visual, series } });
    expect('block' in ok && ok.block.kind === 'slide' && ok.block.visual).toMatchObject({ type: 'chart', chart: { series } });
    const bad = run({ kind: 'slide', headline: 'h', notes: ['n'], visual: { ...visual, series: [{ key: 'x' }] } });
    expect(bad).toEqual({ error: expect.stringContaining('"x" is not one of the y_axis columns (n, r)') });
  });

  it('rejects malformed input at the schema', () => {
    expect(() => renderBlockSchema.parse({ kind: 'callout', tone: 'shout', body: 'x' })).toThrow();
    expect(() => renderBlockSchema.parse({ kind: 'kpis', tiles: [] })).toThrow();
    expect(() => renderBlockSchema.parse({ kind: 'slide', headline: 'h', notes: [], visual: { type: 'kpis', tiles: [{ label: 'a', value: 1 }] } })).toThrow();
  });

  it('tells the model what was drawn', () => {
    expect(renderedBlockText({ kind: 'callout', tone: 'caveat', body: 'b' })).toBe('Rendered callout block. It is shown to the user under your reply.');
    expect(renderedBlockText({ kind: 'slide', headline: 'H', notes: ['n'], visual: { type: 'kpis', tiles: [] } })).toBe(
      'Rendered slide "H". It is shown to the user under your reply.',
    );
  });
});

describe('renderBlockInput', () => {
  const block = (input: unknown) => {
    const result = run(input);
    if ('error' in result) throw new Error(result.error);
    return result.block;
  };
  const table = { data: [{ plan: 'Pro', arr: 1, extra: 'x' }, { plan: 'Team', arr: 2, extra: 'y' }], columns: [{ key: 'plan' }, { key: 'arr', bar: true }], highlight_rows: [1] };

  it('gives back the input a block was built from, so it rebuilds the same block', () => {
    for (const input of [
      { kind: 'kpis', title: 'Q3', tiles: [{ label: 'ARR', value: 1, format: 'currency', delta: { value: 2, unit: 'percent' }, sparkline: [1, 2] }] },
      { kind: 'callout', tone: 'caveat', body: 'Late data.' },
      { kind: 'table', title: 'Plans', table, caption: 'By ARR' },
      { kind: 'slide', kicker: 'K', headline: 'H', visual: { type: 'chart', data: [{ m: 'Jan', y: 1 }], chart_type: 'line', x_axis: 'm', y_axis: 'y', takeaway: 'Up.' }, notes: ['n'], source: 'S' },
      { kind: 'slide', headline: 'H', visual: { type: 'table', table }, notes: ['n'] },
      { kind: 'slide', headline: 'H', visual: { type: 'kpis', tiles: [{ label: 'ARR', value: 1 }] }, notes: ['n'] },
    ]) {
      const built = block(input);
      expect(block(renderBlockInput(built))).toEqual(built);
    }
  });
});

describe('chart annotations', () => {
  const chart = (extra: Record<string, unknown>) =>
    executeGenerateChart(generateChartSchema.parse({ data: [{ m: 'Jan', y: 1 }, { m: 'Feb', y: 2 }], chart_type: 'line', x_axis: 'm', y_axis: 'y', ...extra })).chart;

  it('keeps generate_chart output unchanged without annotations', () => {
    expect(chart({})).not.toHaveProperty('annotations');
    expect(chart({ annotations: {} })).not.toHaveProperty('annotations');
  });

  it('accepts annotations on known x values and series', () => {
    expect(annotationProblem(chart({ annotations: { highlights: [{ x: 'Feb', series: 'y' }], bands: [{ axis: 'x', from: 'Jan', to: 'Feb' }] } }))).toBeNull();
  });

  it('names the problem for unknown series and unsupported charts', () => {
    expect(annotationProblem(chart({ annotations: { highlights: [{ x: 'Feb', series: 'z' }] } }))).toContain('"z" is not one of the y_axis columns');
    expect(annotationProblem(chart({ chart_type: 'pie', annotations: { reference_lines: [{ y: 1 }] } }))).toContain('line, area and vertical bar');
  });
});
