// @vitest-environment jsdom
import { cloneElement, type ReactElement } from 'react';
import { afterEach, beforeAll, describe, expect, it, vi } from 'vitest';
import { act, cleanup, render } from '@testing-library/react';
import type { ChartConfig } from '@/types';

/**
 * Which recharts elements ShadcnChart draws for a bar + line combo and a
 * right-hand y axis, and that a chart without series is drawn as before.
 * jsdom has no layout, so recharts' ResponsiveContainer is swapped for a
 * fixed size; everything else is the real chart.
 */
vi.mock('recharts', async (importOriginal) => ({
  ...(await importOriginal<typeof import('recharts')>()),
  ResponsiveContainer: ({ children }: { children: ReactElement<{ width?: number; height?: number }> }) => (
    <div>{cloneElement(children, { width: 600, height: 300 })}</div>
  ),
}));

// The tooltip's Total row is the `total` prop ShadcnChart hands its tooltip
// content; recorded per render, since jsdom can't hover a chart to show it.
type Total = ((row: Record<string, unknown>) => number | null) | undefined;
const totals: Total[] = [];
vi.mock('@/components/ui/chart', async (importOriginal) => {
  const ui = await importOriginal<typeof import('@/components/ui/chart')>();
  return {
    ...ui,
    ChartTooltip: (props: Parameters<typeof ui.ChartTooltip>[0]) => {
      totals.push((props.content as ReactElement<{ total?: Total }> | undefined)?.props.total);
      return <ui.ChartTooltip {...props} />;
    },
  };
});

const { ShadcnChart } = await import('./ShadcnChart');

// No canvas in jsdom: annotation labels fall back to estimated widths.
beforeAll(() => {
  HTMLCanvasElement.prototype.getContext = (() => null) as never;
});

afterEach(() => {
  cleanup();
  totals.length = 0;
});

const data = [
  { day: 'Mon', orders: 120, conversion_rate: 12 },
  { day: 'Tue', orders: 30, conversion_rate: 48 },
  { day: 'Wed', orders: 75, conversion_rate: 30 },
];
const config = (extra: Partial<ChartConfig> = {}): ChartConfig => ({
  type: 'bar', data, xAxis: 'day', yAxis: ['orders', 'conversion_rate'], ...extra,
});
const draw = (c: ChartConfig, props: { inline?: boolean } = {}) =>
  render(<ShadcnChart config={c} compact={false} surface="white" {...props} />).container;

const yAxes = (el: HTMLElement) => [...el.querySelectorAll('.recharts-yAxis')];
/** The tick labels of the y axis on one side. */
const ticks = (el: HTMLElement, side: 'left' | 'right') =>
  [...el.querySelectorAll(`.recharts-yAxis-tick-labels text[orientation="${side}"]`)].map((t) => Number(t.textContent));
/** Markup without the ids React and recharts generate per render. */
const markup = (el: HTMLElement) => el.innerHTML.replace(/_r_\w+_/g, 'id').replace(/recharts\d+/g, 'recharts');
const bars = (el: HTMLElement) => el.querySelectorAll('.recharts-bar-rectangle').length;
const lines = (el: HTMLElement) => el.querySelectorAll('.recharts-line').length;

describe('ShadcnChart without series', () => {
  it('draws a bar chart with one y axis and bars only', () => {
    const el = draw(config());
    expect(yAxes(el)).toHaveLength(1);
    expect(bars(el)).toBe(6);
    expect(lines(el)).toBe(0);
  });

  it('draws a line chart with one y axis and lines only', () => {
    const el = draw(config({ type: 'line' }));
    expect(yAxes(el)).toHaveLength(1);
    expect(bars(el)).toBe(0);
    expect(lines(el)).toBe(2);
  });

  it('draws a series list that only repeats the defaults exactly like none', () => {
    const plain = markup(draw(config()));
    cleanup();
    const repeated = markup(draw(config({ series: [{ key: 'orders', type: 'bar', axis: 'left' }] })));
    expect(repeated).toBe(plain);
  });

  it('ignores series on a chart type that cannot take it', () => {
    const el = draw(config({ type: 'area', series: [{ key: 'conversion_rate', axis: 'right' }] }));
    expect(yAxes(el)).toHaveLength(1);
  });
});

describe('ShadcnChart bar + line combo on two axes', () => {
  const combo = config({ series: [{ key: 'orders', type: 'bar' }, { key: 'conversion_rate', type: 'line', axis: 'right' }] });

  it('draws bars for one series, a line for the other, and a right-hand axis', () => {
    const el = draw(combo);
    expect(bars(el)).toBe(3);
    expect(lines(el)).toBe(1);
    expect(yAxes(el)).toHaveLength(2);
    expect(ticks(el, 'left').length).toBeGreaterThan(0);
    expect(ticks(el, 'right').length).toBeGreaterThan(0);
  });

  it('draws a horizontal grid line at each left-axis tick', () => {
    const el = draw(combo);
    expect(el.querySelectorAll('.recharts-cartesian-grid-horizontal line').length).toBe(ticks(el, 'left').length);
  });

  it('scales each axis to its own series', () => {
    const el = draw(combo);
    expect(Math.max(...ticks(el, 'left'))).toBeGreaterThanOrEqual(120);
    expect(Math.max(...ticks(el, 'right'))).toBeLessThanOrEqual(60);
  });

  it('puts a line chart series on the right axis too', () => {
    const el = draw(config({ type: 'line', series: [{ key: 'conversion_rate', axis: 'right' }] }));
    expect(lines(el)).toBe(2);
    expect(yAxes(el)).toHaveLength(2);
  });

  it('draws one y axis for a combo with every series on the left', () => {
    const el = draw(config({ series: [{ key: 'conversion_rate', type: 'line' }] }));
    expect(bars(el)).toBe(3);
    expect(lines(el)).toBe(1);
    expect(yAxes(el)).toHaveLength(1);
  });

  it('draws annotations on a combo without crashing', () => {
    const el = draw({ ...combo, annotations: { referenceLines: [{ y: 50, label: 'Target' }], events: [{ x: 'Tue', label: 'Release' }], highlights: [{ x: 'Tue', series: 'conversion_rate', label: 'Peak' }] } });
    expect(el.querySelectorAll('.recharts-reference-line').length).toBe(2);
    expect(el.querySelectorAll('.recharts-reference-dot').length).toBe(1);
  });

  it("tilts a bar combo's category labels in an answer, as a bar chart does", () => {
    const tilted = (c: ChartConfig) => [...draw(c, { inline: true }).querySelectorAll('.recharts-xAxis-tick-labels text')]
      .every((label) => label.getAttribute('transform')?.includes('rotate(-35'));
    expect(tilted(config())).toBe(true);
    cleanup();
    expect(tilted(combo)).toBe(true);
    cleanup();
    expect(tilted({ ...combo, type: 'line', series: [{ key: 'orders', type: 'bar' }, { key: 'conversion_rate', axis: 'right' }] })).toBe(false);
  });

  it('labels a highlighted line in a bar combo with a dot, and a highlighted bar without one', () => {
    const radius = (series: string) => {
      const el = draw({ ...combo, annotations: { highlights: [{ x: 'Tue', series }] } });
      const r = el.querySelector('.recharts-reference-dot circle, .recharts-reference-dot-dot')?.getAttribute('r') ?? null;
      cleanup();
      return r;
    };
    expect(radius('conversion_rate')).toBe('5');
    expect(radius('orders')).toBe('0');
  });

  it('draws a stored null series as none', () => {
    const el = draw(config({ series: null as unknown as ChartConfig['series'] }));
    expect(bars(el)).toBe(6);
  });

  it('draws a stored entry with an unknown axis or type as a plain bar chart', () => {
    const plain = markup(draw(config()));
    cleanup();
    const bogus = config({ series: [{ key: 'publish_rate', type: 'line', axis: 'bogus' }, { key: 'failed_cvc', type: 'area' }] as unknown as ChartConfig['series'] });
    expect(markup(draw(bogus))).toBe(plain);
  });

  it('draws null entries and keys no longer in yAxis as a plain bar chart', () => {
    const el = draw(config({ series: [null, { key: 'gone', type: 'line', axis: 'right' }] as unknown as ChartConfig['series'] }));
    expect(bars(el)).toBe(6);
    expect(lines(el)).toBe(0);
    expect(yAxes(el)).toHaveLength(1);
  });
});

describe('ShadcnChart Total row on a combo', () => {
  const rows = [{ day: 'Mon', web: 10, app: 5, rate: 40 }];
  const stackedCombo = (series: ChartConfig['series']): ChartConfig =>
    ({ type: 'bar', data: rows, xAxis: 'day', yAxis: ['web', 'app', 'rate'], stacked: true, series });
  const lastTotal = () => totals[totals.length - 1];

  it('keeps the stack Total for a bar + line combo on the left axis, summing the bars only', () => {
    draw(stackedCombo([{ key: 'rate', type: 'line' }]));
    expect(lastTotal()?.({ s0: 10, s1: 5, s2: 40 })).toBe(15);
  });

  it('drops it once a series is on the right axis', () => {
    draw(stackedCombo([{ key: 'rate', type: 'line', axis: 'right' }]));
    expect(lastTotal()).toBeUndefined();
  });

  it('drops it when only one bar is left to sum', () => {
    draw(config({ stacked: true, series: [{ key: 'conversion_rate', type: 'line' }] }));
    expect(lastTotal()).toBeUndefined();
  });

  it('sums every series of a stacked bar chart without series, as before', () => {
    draw({ ...stackedCombo(undefined), series: undefined });
    expect(lastTotal()?.({ s0: 10, s1: 5, s2: 40 })).toBe(55);
  });
});

// Annotation labels drawn together (annotation-labels.ts) through Recharts'
// scales: checks the wiring, i.e. that every kind's label is in the one
// layout, not the layout itself.
describe('ShadcnChart annotation labels', () => {
  const days = Array.from({ length: 20 }, (_, i) => `2026-10-${String(i + 1).padStart(2, '0')}`);
  const signups = days.map((day, i) => ({ day, signups: 100 + i * 5 }));

  async function drawAnnotated(annotations: ChartConfig['annotations'], compact = false) {
    const c = { type: 'line', data: signups, xAxis: 'day', yAxis: 'signups', annotations } as ChartConfig;
    const view = render(<ShadcnChart config={c} compact={compact} surface="#fff" />);
    // The strip's rows are reported after the first layout.
    await act(async () => {});
    return view.container;
  }

  /** Each label: its text and its chip's box. */
  function labels(container: HTMLElement) {
    return [...container.querySelectorAll('svg text[font-size="11"]')].map((text) => {
      const rect = text.previousElementSibling as SVGRectElement;
      const n = (name: string) => Number(rect.getAttribute(name));
      return { text: text.textContent ?? '', x: n('x'), y: n('y'), w: n('width'), h: n('height') };
    });
  }

  const overlap = (a: ReturnType<typeof labels>[number], b: ReturnType<typeof labels>[number]) =>
    a.x < b.x + b.w && b.x < a.x + a.w && a.y < b.y + b.h && b.y < a.y + a.h;
  const gridTop = (container: HTMLElement) =>
    Math.min(...[...container.querySelectorAll('.recharts-cartesian-grid-horizontal line')].map((l) => Number(l.getAttribute('y1'))));

  it('lays out labels of every kind without any two overlapping', async () => {
    const container = await drawAnnotated({
      events: [
        { x: '2026-10-05', label: 'Promo start' },
        { x: '2026-10-06', label: 'v5.2 release' },
      ],
      bands: [{ axis: 'x', from: '2026-10-05', to: '2026-10-09', label: 'Promo period' }],
      highlights: [{ x: '2026-10-15', label: 'Peak day' }],
      referenceLines: [
        { y: 150, label: 'Q3 goal' },
        { y: 148, label: 'Last year' },
      ],
    });
    const placed = labels(container);
    expect(placed.map((l) => l.text).sort()).toEqual(['Last year', 'Peak day', 'Promo period', 'Promo start', 'Q3 goal', 'v5.2 release']);
    for (const [i, a] of placed.entries()) {
      for (const b of placed.slice(i + 1)) expect(overlap(a, b), `${a.text} overlaps ${b.text}`).toBe(false);
    }
  });

  it('puts x-tied labels in a strip above the plot and y-tied ones inside it', async () => {
    const container = await drawAnnotated({
      events: [{ x: '2026-10-05', label: 'Launch' }],
      referenceLines: [{ y: 150, label: 'target' }],
    });
    const top = gridTop(container);
    const byText = Object.fromEntries(labels(container).map((l) => [l.text, l]));
    expect(byText.Launch.y + byText.Launch.h).toBeLessThanOrEqual(top);
    expect(byText.target.y).toBeGreaterThan(top);
  });

  it('places labels on a combo, scaled on its left axis', async () => {
    const container = draw({
      ...config({ series: [{ key: 'orders', type: 'bar' }, { key: 'conversion_rate', type: 'line', axis: 'right' }] }),
      annotations: {
        referenceLines: [{ y: 50, label: 'Target' }],
        events: [{ x: 'Tue', label: 'Release' }],
        highlights: [{ x: 'Wed', series: 'conversion_rate', label: 'Peak' }, { x: 'Wed', series: 'orders', label: 'Record' }],
      },
    });
    await act(async () => {});
    const top = gridTop(container);
    const byText = Object.fromEntries(labels(container).map((l) => [l.text, l]));
    expect(Object.keys(byText).sort()).toEqual(['Peak', 'Record', 'Release', 'Target']);
    expect(byText.Release.y + byText.Release.h).toBeLessThanOrEqual(top);
    expect(byText.Target.y).toBeGreaterThan(top);
    // Each highlight's label points down into the plot, to its own axis's value.
    const layer = container.querySelector('svg text[font-size="11"]')!.closest('g')!.parentElement!;
    const connectors = [...layer.querySelectorAll(':scope > line')].map((l) => Number(l.getAttribute('y2')));
    expect(connectors).toHaveLength(2);
    for (const y2 of connectors) expect(y2).toBeGreaterThan(top);
  });

  it('shows labels past the row limit as numbered markers, listed under the chart', async () => {
    const events = ['2026-10-05', '2026-10-06', '2026-10-07', '2026-10-08'].map((x, i) => ({ x, label: `Event number ${i + 1}` }));
    const container = await drawAnnotated({ events }, true);
    const texts = labels(container).map((l) => l.text);
    expect(texts.filter((t) => /^\d+$/.test(t))).toEqual(['1', '2']);
    expect(container.querySelector('p')?.textContent).toBe('1 Event number 3 · 2 Event number 4');
  });

  it('reserves no strip without annotation labels', async () => {
    const container = await drawAnnotated(undefined);
    expect(labels(container)).toEqual([]);
    expect(container.querySelector('p')).toBeNull();
  });
});
