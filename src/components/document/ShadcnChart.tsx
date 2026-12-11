'use client';

import { useEffect, useId, useState } from 'react';
import {
  Area,
  AreaChart,
  Bar,
  BarChart,
  CartesianGrid,
  Cell,
  ComposedChart,
  Line,
  LineChart,
  Pie,
  PieChart,
  ReferenceArea,
  ReferenceDot,
  ReferenceLine,
  Scatter,
  ScatterChart,
  XAxis,
  YAxis,
  DefaultZIndexes,
  usePlotArea,
  useXAxisScale,
  useYAxisScale,
  ZIndexLayer,
} from 'recharts';
import {
  ChartContainer,
  ChartLegend,
  ChartLegendContent,
  ChartTooltip,
  ChartTooltipContent,
} from '@/components/ui/chart';
import { ChartConfig } from '@/types';
import { adaptChartConfig, showsTotal, sumSeries } from '@/lib/charts/shadcn-adapter';
import { useBranding } from '@/hooks/useBranding';
import { formatAxisLabel, formatCompactNumber } from '@/lib/charts/format';
import { isComposed, seriesDrawing } from '@/lib/charts/series';
import {
  LABEL_ROW,
  layoutXLabels,
  layoutYLabels,
  measureTextWidth,
  type XLabelInput,
  type YLabelInput,
} from '@/lib/charts/annotation-labels';

/** Tilted category labels stop here, with an ellipsis. */
const MAX_TICK_CHARS = 24;
function truncateTick(label: string): string {
  return label.length > MAX_TICK_CHARS ? `${label.slice(0, MAX_TICK_CHARS - 1)}…` : label;
}

interface ShadcnChartProps {
  config: ChartConfig;
  /** Narrow layout: dashboard widget or phone. */
  compact: boolean;
  /** Colour of the surface the chart sits on, for the gaps between fills. */
  surface: string;
  /** Drawn in an answer: tilted labels for every category, slimmer bars, the tooltip beside the bars. */
  inline?: boolean;
  /** Value format for axis ticks and tooltips; defaults to compact ticks and full tooltip values. */
  formatValue?: (value: number) => string;
}

/**
 * Draws a ChartConfig with shadcn/ui charts. Fills its parent; the frame
 * (title, export, height) belongs to ChartView. Sankey is drawn by SankeyChart —
 * shadcn ships no Sankey.
 */
export function ShadcnChart({ config, compact, surface, inline = false, formatValue }: ShadcnChartProps) {
  const gradientId = useId().replace(/:/g, '');
  // Series toggled off from the legend, by entity name (column name, or the
  // slice's category for a pie) rather than slot key, so a refresh that
  // reorders the rows does not hide a different series.
  const [hiddenEntities, setHiddenEntities] = useState<ReadonlySet<string>>(() => new Set());
  // Rows of the label strip above the plot and the labels shown as numbered
  // markers, reported by AnnotationLabels once it has laid them out.
  const [labelStrip, setLabelStrip] = useState<LabelStrip>(NO_STRIP);

  const { chartPalette } = useBranding();
  const adapted = adaptChartConfig(config, chartPalette);
  const { chartConfig, series, sliceKey } = adapted;
  const entityFor = (key: string) =>
    String(series.find((s) => s.key === key)?.source ?? chartConfig[key]?.label ?? key);
  const hiddenKeys = new Set(
    Object.keys(chartConfig).filter((key) => hiddenEntities.has(entityFor(key))),
  );
  const toggleSeries = (key: string) => {
    const entity = entityFor(key);
    setHiddenEntities((prev) => {
      const next = new Set(prev);
      if (!next.delete(entity)) next.add(entity);
      return next;
    });
  };
  // A pie has no per-slice `hide`; zeroing the value removes the slice while
  // keeping its legend entry, so it can be clicked back on.
  const data = sliceKey
    ? adapted.data.map((row) => (hiddenKeys.has(String(row[sliceKey])) ? { ...row, value: 0 } : row))
    : adapted.data;
  const visibleSeries = series.filter(({ key }) => !hiddenKeys.has(key));
  const isMultiSeries = series.length > 1;
  const visibleKeys = visibleSeries.map(({ key }) => key);
  // Bars and lines (or two axes) in one chart: drawn by ComposedChart below.
  const composed = isComposed(config);
  const hasRight = composed && series.some(({ source }) => seriesDrawing(config, source).axis === 'right');
  // A total across axes (a count and a rate) is meaningless, so none with a right
  // axis. Otherwise a combo sums its bars (all on the left), not the line drawn
  // over them: a stacked bar + line keeps the stack's Total it had without series.
  const barSeries = composed ? series.filter(({ source }) => seriesDrawing(config, source).type === 'bar') : series;
  const totalKeys = composed ? barSeries.filter(({ key }) => !hiddenKeys.has(key)).map(({ key }) => key) : visibleKeys;
  const total = showsTotal(config, barSeries.length) && !hasRight
    ? (row: Record<string, unknown>) => sumSeries(row, totalKeys)
    : undefined;
  const { xAxis, stacked } = config;
  const yScale = config.yDomain ? { domain: config.yDomain, allowDataOverflow: true } : {};
  // Stacked segments and pie slices get a surface-coloured hairline so adjacent
  // fills read as separate bands.
  const strip = config.annotations ? labelStrip : NO_STRIP;
  const margin = { top: 8 + strip.rows * LABEL_ROW, right: 12, left: 0, bottom: 0 };
  // In a composed chart every reference mark names the axis it is scaled on: the
  // left one, but a highlight sits on its own series' axis. A chart with one
  // axis keeps recharts' default.
  const onLeft = composed ? { yAxisId: 'left' } : {};

  const xAxisProps = {
    dataKey: xAxis,
    tickLine: false,
    axisLine: false,
    tickMargin: 8,
    minTickGap: compact ? 24 : 32,
    tickFormatter: formatAxisLabel,
  };
  const yAxisProps = {
    tickLine: false,
    axisLine: false,
    tickMargin: 4,
    width: compact ? 40 : 48,
    tickFormatter: formatValue ?? formatCompactNumber,
    ...yScale,
  };
  // The tooltip lists series in the order they are drawn: a stack reads top
  // segment first, as the bar does; everything else follows the legend.
  const seriesRank = (item: { dataKey?: unknown }) => {
    const i = series.findIndex(({ key }) => key === item.dataKey);
    return stacked ? -i : i;
  };
  // Bars: the tooltip floats level with the top of the plot beside the
  // hovered bar, rather than over the bars it describes.
  const barTooltip = inline && config.type === 'bar' && !config.horizontal;
  const tooltip = (
    <ChartTooltip
      offset={barTooltip ? 24 : 10}
      position={barTooltip ? { y: margin.top } : undefined}
      content={
        <ChartTooltipContent
          labelFormatter={(label) => formatAxisLabel(label)}
          valueFormatter={formatValue && ((v) => (typeof v === 'number' ? formatValue(v) : String(v)))}
          total={total}
          order={seriesRank}
        />
      }
    />
  );
  // Annotations (story blocks): drawn after the series so they sit on top.
  // x values are matched to the rows by string, then the row's own value is
  // used so a numeric category still lines up. Their labels are laid out
  // together by AnnotationLabels, so none of them is drawn by Recharts.
  const annotationLayers = () => {
    const a = config.annotations;
    if (!a) return null;
    const rowAt = (x: string | number) => data.find((row) => String(row[xAxis]) === String(x));
    const xOf = (x: string | number) => rowAt(x)?.[xAxis] ?? x;
    const ink = 'var(--muted-foreground)';
    const highlights = (a.highlights ?? []).flatMap((h, i) => {
      const row = rowAt(h.x);
      const s = series.find(({ source }) => source === (h.series ?? series[0]?.source));
      const y = row && s ? Number(row[s.key]) : NaN;
      if (!row || !s || !Number.isFinite(y) || hiddenKeys.has(s.key)) return [];
      // In a combo the highlighted series may be a line on a bar chart, or bars on a line chart.
      const drawing = composed ? seriesDrawing(config, s.source) : null;
      const onBar = (drawing?.type ?? config.type) === 'bar';
      return [{ i, x: row[xAxis], y, key: s.key, label: h.label, onBar, yAxisId: drawing?.axis }];
    });
    const labels: AnnotationLabel[] = [
      ...(a.events ?? []).map((e, i) => ({ key: `event-${i}`, axis: 'x' as const, kind: 'beside' as const, at: [xOf(e.x)], label: e.label, connector: true })),
      ...(a.bands ?? []).map((b, i) =>
        b.axis === 'x'
          ? { key: `band-${i}`, axis: 'x' as const, kind: 'center' as const, at: [xOf(b.from), xOf(b.to)], label: b.label }
          : { key: `band-${i}`, axis: 'y' as const, at: [Math.max(Number(b.from), Number(b.to))], label: b.label, inside: true },
      ),
      ...(a.referenceLines ?? []).map((r, i) => ({ key: `ref-${i}`, axis: 'y' as const, at: [r.y], label: r.label })),
      // Dot radius plus its stroke, so the connector stops at the dot; a bar has no dot.
      ...highlights.map((h) => ({ key: `dot-${h.i}`, axis: 'x' as const, kind: 'center' as const, at: [h.x], label: h.label, point: { y: h.y, yAxisId: h.yAxisId, gap: h.onBar ? 2 : 7 } })),
    ].filter((l) => l.label);
    return [
      ...(a.bands ?? []).map((b, i) =>
        b.axis === 'y' ? (
          <ReferenceArea key={`band-${i}`} {...onLeft} y1={Number(b.from)} y2={Number(b.to)} fill={ink} fillOpacity={0.08} strokeOpacity={0} ifOverflow="extendDomain" />
        ) : (
          <ReferenceArea key={`band-${i}`} {...onLeft} x1={xOf(b.from)} x2={xOf(b.to)} fill={ink} fillOpacity={0.08} strokeOpacity={0} />
        ),
      ),
      ...(a.referenceLines ?? []).map((r, i) => (
        <ReferenceLine key={`ref-${i}`} {...onLeft} y={r.y} stroke={ink} strokeDasharray="4 4" ifOverflow="extendDomain" />
      )),
      ...(a.events ?? []).map((e, i) => (
        <ReferenceLine key={`event-${i}`} {...onLeft} x={xOf(e.x)} stroke={ink} strokeDasharray="2 3" />
      )),
      // A highlighted bar gets no dot: on a plain one-series bar chart the other
      // bars are dimmed (emphasis, below); a combo doesn't dim.
      ...highlights.map((h) => (
        <ReferenceDot key={`dot-${h.i}`} {...(h.yAxisId ? { yAxisId: h.yAxisId } : {})} x={h.x} y={h.y} r={h.onBar ? 0 : 5} fill={`var(--color-${h.key})`} stroke={h.onBar ? 'none' : surface} strokeWidth={2} />
      )),
      <AnnotationLabels key="annotation-labels" labels={labels} yAxisId={composed ? 'left' : undefined} maxRows={compact ? 2 : 3} ink={ink} surface={surface} onLayout={setLabelStrip} />,
    ];
  };

  const legend = isMultiSeries ? (
    <ChartLegend
      content={<ChartLegendContent className="flex-wrap" onItemClick={toggleSeries} hiddenKeys={hiddenKeys} />}
    />
  ) : null;

  // Every category gets a label, tilted so long names fit, while they can
  // still be read (on a phone the axis thins them as before). Used by bar
  // charts, combo charts of type bar included.
  const barCategoryLayout = () => {
    const tiltLabels = inline && !compact && data.length <= 24;
    const labelLength = (row: Record<string, unknown> | undefined) =>
      Math.min(formatAxisLabel(row?.[xAxis]).length, MAX_TICK_CHARS);
    const longestLabel = tiltLabels ? Math.max(...data.map(labelLength)) : 0;
    const categoryAxisProps = tiltLabels
      ? {
          ...xAxisProps,
          interval: 0,
          angle: -35,
          textAnchor: 'end' as const,
          // Room for the longest label at 35°, about 4px a character.
          height: Math.min(120, 16 + longestLabel * 4),
          tickFormatter: (value: unknown) => truncateTick(formatAxisLabel(value)),
        }
      : xAxisProps;
    // A tilted first label leans left past the y-axis: room for it inside
    // the card (about 4.5px a character at 35°, less the axis width).
    const barMargin = tiltLabels ? { ...margin, left: Math.min(96, Math.max(8, labelLength(data[0]) * 4.5 - 24)) } : margin;
    return { categoryAxisProps, barMargin };
  };

  // Bar + line combo and/or a right-hand y axis. Series are drawn bars first so
  // lines sit on top; each names its axis by yAxisId. yDomain bounds the left axis
  // only (the right one is a different measure); the formatter is shared.
  const renderComposed = () => {
    const drawn = series.map((s) => ({ ...s, ...seriesDrawing(config, s.source) }));
    const grouped = inline && drawn.filter(({ type }) => type === 'bar').length > 1 && !stacked;
    // A bar chart's category axis and room for tilted labels; a line chart's plain axis.
    const { categoryAxisProps, barMargin } = config.type === 'bar'
      ? barCategoryLayout()
      : { categoryAxisProps: xAxisProps, barMargin: margin };
    return (
      <ComposedChart
        accessibilityLayer
        data={data}
        margin={barMargin}
        stackOffset={stacked ? 'sign' : undefined}
        barCategoryGap={inline ? (grouped ? '30%' : '24%') : undefined}
        barGap={grouped ? 3 : undefined}
      >
        {/* The grid follows the left axis's ticks; without an id it reads an implicit axis 0, which a composed chart doesn't have. */}
        <CartesianGrid vertical={false} yAxisId="left" />
        <XAxis {...categoryAxisProps} />
        <YAxis yAxisId="left" {...yAxisProps} />
        {/* Same tick formatter as the left axis: the formatValue prop is one formatter for the whole chart. */}
        {hasRight && (
          <YAxis
            yAxisId="right"
            orientation="right"
            tickLine={false}
            axisLine={false}
            tickMargin={4}
            width={yAxisProps.width}
            tickFormatter={yAxisProps.tickFormatter}
          />
        )}
        {tooltip}
        {legend}
        {drawn.filter(({ type }) => type === 'bar').map(({ key, axis }) => {
          // Stacks are per axis (recharts stacks only bars on one axis); the top
          // visible segment of each is rounded.
          const stack = drawn.filter((d) => d.type === 'bar' && d.axis === axis && !hiddenKeys.has(d.key));
          const isTop = key === stack[stack.length - 1]?.key;
          return (
            <Bar
              key={key}
              yAxisId={axis}
              dataKey={key}
              hide={hiddenKeys.has(key)}
              fill={`var(--color-${key})`}
              radius={stacked && !isTop ? 0 : [4, 4, 0, 0]}
              maxBarSize={inline ? (grouped ? 24 : 40) : 48}
              stackId={stacked ? `stack-${axis}` : undefined}
              stroke={stacked ? surface : undefined}
              strokeWidth={stacked ? 2 : undefined}
              isAnimationActive={false}
            />
          );
        })}
        {drawn.filter(({ type }) => type === 'line').map(({ key, axis }) => (
          <Line
            key={key}
            yAxisId={axis}
            dataKey={key}
            hide={hiddenKeys.has(key)}
            type="monotone"
            stroke={`var(--color-${key})`}
            strokeWidth={2}
            dot={false}
            activeDot={{ r: 4, strokeWidth: 0 }}
            isAnimationActive={false}
          />
        ))}
        {annotationLayers()}
      </ComposedChart>
    );
  };

  const renderChart = () => {
    if (composed) return renderComposed();
    switch (config.type) {
      case 'area':
        return (
          <AreaChart accessibilityLayer data={data} margin={margin}>
            <defs>
              {series.map(({ key }) => (
                <linearGradient key={key} id={`${gradientId}-${key}`} x1="0" y1="0" x2="0" y2="1">
                  <stop offset="5%" stopColor={`var(--color-${key})`} stopOpacity={0.35} />
                  <stop offset="95%" stopColor={`var(--color-${key})`} stopOpacity={0.04} />
                </linearGradient>
              ))}
            </defs>
            <CartesianGrid vertical={false} />
            <XAxis {...xAxisProps} />
            <YAxis {...yAxisProps} />
            {tooltip}
            {legend}
            {series.map(({ key }) => (
              <Area
                key={key}
                dataKey={key}
                hide={hiddenKeys.has(key)}
                type="monotone"
                stroke={`var(--color-${key})`}
                strokeWidth={2}
                fill={`url(#${gradientId}-${key})`}
                stackId={stacked ? 'stack' : undefined}
                isAnimationActive={false}
              />
            ))}
            {annotationLayers()}
          </AreaChart>
        );

      case 'line':
        return (
          <LineChart accessibilityLayer data={data} margin={margin}>
            <CartesianGrid vertical={false} />
            <XAxis {...xAxisProps} />
            <YAxis {...yAxisProps} />
            {tooltip}
            {legend}
            {series.map(({ key }) => (
              <Line
                key={key}
                dataKey={key}
                hide={hiddenKeys.has(key)}
                type="monotone"
                stroke={`var(--color-${key})`}
                strokeWidth={2}
                dot={false}
                activeDot={{ r: 4, strokeWidth: 0 }}
                isAnimationActive={false}
              />
            ))}
            {annotationLayers()}
          </LineChart>
        );

      case 'bar': {
        if (config.horizontal && !isMultiSeries) {
          const categoryWidth = config.categoryWidth ?? 150;
          return (
            <BarChart accessibilityLayer data={data} layout="vertical" margin={{ ...margin, right: 24 }}>
              <CartesianGrid horizontal={false} />
              <XAxis
                type="number"
                tickLine={false}
                axisLine={false}
                tickFormatter={formatValue ?? formatCompactNumber}
                {...yScale}
              />
              <YAxis
                type="category"
                dataKey={xAxis}
                tickLine={false}
                axisLine={false}
                width={compact ? Math.min(categoryWidth, 90) : categoryWidth}
                interval={compact ? 'preserveStartEnd' : 0}
              />
              {tooltip}
              <Bar dataKey={series[0].key} fill={`var(--color-${series[0].key})`} radius={[0, 4, 4, 0]} maxBarSize={48} isAnimationActive={false} />
            </BarChart>
          );
        }

        const { categoryAxisProps, barMargin } = barCategoryLayout();
        // Slimmer bars with wider gaps, most of all side by side.
        const grouped = inline && isMultiSeries && !stacked;

        // One series is one colour — cycling the palette by bar position would
        // colour by rank. Per-bar colour only when an entity map covers every bar.
        const entityColors = config.seriesColors;
        const perBar = !isMultiSeries && Boolean(entityColors) &&
          data.every((row) => entityColors?.[String(row[xAxis])] !== undefined);
        // Highlighted categories stay solid and the rest fade, so the eye lands on them.
        const highlightedX = new Set((config.annotations?.highlights ?? []).map((h) => String(h.x)));
        const emphasis = !isMultiSeries && !perBar && highlightedX.size > 0;

        return (
          // 'sign' keeps negative segments stacking down from zero rather than
          // back over the positives.
          <BarChart
            accessibilityLayer
            data={data}
            margin={barMargin}
            stackOffset={stacked ? 'sign' : undefined}
            barCategoryGap={inline ? (grouped ? '30%' : '24%') : undefined}
            barGap={grouped ? 3 : undefined}
          >
            <CartesianGrid vertical={false} />
            <XAxis {...categoryAxisProps} />
            <YAxis {...yAxisProps} />
            {tooltip}
            {legend}
            {series.map(({ key }) => {
              // Round the top of the highest *visible* segment.
              const isTop = key === visibleSeries[visibleSeries.length - 1]?.key;
              return (
                <Bar
                  key={key}
                  dataKey={key}
                  hide={hiddenKeys.has(key)}
                  fill={`var(--color-${key})`}
                  radius={stacked && !isTop ? 0 : [4, 4, 0, 0]}
                  maxBarSize={inline ? (grouped ? 24 : 40) : 48}
                  stackId={stacked ? 'stack' : undefined}
                  stroke={stacked ? surface : undefined}
                  strokeWidth={stacked ? 2 : undefined}
                  isAnimationActive={false}
                >
                  {perBar && data.map((row, i) => (
                    <Cell key={i} fill={entityColors![String(row[xAxis])]} />
                  ))}
                  {emphasis && data.map((row, i) => (
                    <Cell key={i} fillOpacity={highlightedX.has(String(row[xAxis])) ? 1 : 0.35} />
                  ))}
                </Bar>
              );
            })}
            {annotationLayers()}
          </BarChart>
        );
      }

      case 'pie':
        return (
          <PieChart accessibilityLayer>
            <ChartTooltip content={<ChartTooltipContent nameKey={sliceKey} hideLabel />} />
            <Pie
              data={data}
              dataKey="value"
              nameKey={sliceKey}
              outerRadius={compact ? '70%' : '80%'}
              stroke={surface}
              strokeWidth={2}
              isAnimationActive={false}
            />
            <ChartLegend
              content={
                <ChartLegendContent
                  nameKey={sliceKey}
                  className="flex-wrap gap-x-4 gap-y-1"
                  onItemClick={toggleSeries}
                  hiddenKeys={hiddenKeys}
                />
              }
            />
          </PieChart>
        );

      case 'scatter': {
        const numericX = typeof data[0]?.[xAxis] === 'number';
        const y = series[0];
        return (
          <ScatterChart accessibilityLayer margin={margin}>
            <CartesianGrid vertical={false} />
            <XAxis
              {...xAxisProps}
              type={numericX ? 'number' : 'category'}
              name={xAxis}
              tickFormatter={numericX ? formatCompactNumber : formatAxisLabel}
            />
            <YAxis {...yAxisProps} dataKey={y.key} name={y.source} />
            <ChartTooltip cursor={{ strokeDasharray: '3 3' }} content={<ChartTooltipContent hideLabel />} />
            <Scatter data={data} fill={`var(--color-${y.key})`} fillOpacity={0.7} isAnimationActive={false} />
          </ScatterChart>
        );
      }

      default:
        return null;
    }
  };

  const chart = renderChart();
  if (!chart) {
    return <div className="text-sm text-muted-foreground">Unsupported chart type</div>;
  }

  return (
    <div className="flex h-full w-full flex-col">
      <ChartContainer config={chartConfig} className="aspect-auto min-h-0 w-full flex-1">
        {chart}
      </ChartContainer>
      {strip.notes.length > 0 && (
        // Labels that did not fit above the chart, by marker number: readable
        // on a phone, where a hover title is not.
        <p className="mt-1 text-[11px] leading-4 text-muted-foreground">
          {strip.notes.map((n, i) => (
            <span key={n.marker}>
              {i > 0 && ' · '}
              <span className="font-medium tabular-nums">{n.marker}</span> {n.label}
            </span>
          ))}
        </p>
      )}
    </div>
  );
}

interface LabelStrip {
  rows: number;
  notes: Array<{ marker: number; label: string }>;
}

const NO_STRIP: LabelStrip = { rows: 0, notes: [] };

/**
 * One annotation's label: tied to x values (an event line, the ends of an
 * x-band, a highlighted point) or to a y value (a reference line, the top of a
 * y-band, `inside` it).
 */
type AnnotationLabel =
  | { key: string; axis: 'x'; kind: XLabelInput['kind']; at: unknown[]; label?: string; connector?: boolean; point?: HighlightPoint }
  | { key: string; axis: 'y'; at: number[]; label?: string; inside?: boolean };

/**
 * A highlighted value, which its label points down to from the strip: the
 * label is no longer beside it, and a highlighted bar in a combo has neither a
 * dot nor dimmed neighbours. `gap` stops the line short of the dot.
 */
interface HighlightPoint {
  y: number;
  yAxisId?: string;
  gap: number;
}

/**
 * Every annotation label, laid out together (`annotation-labels.ts`): x-tied
 * labels in rows in a strip above the plot, y-tied ones at the right edge,
 * pushed apart. Each sits on a chip of the chart's surface colour in Recharts'
 * label layer, so lines and series don't run through the text. Reports the
 * strip's rows and the labels shown as markers to the chart, which makes room
 * for the strip and lists the markers under the chart.
 */
function AnnotationLabels({
  labels,
  yAxisId,
  maxRows,
  ink,
  surface,
  onLayout,
}: {
  labels: AnnotationLabel[];
  /** The axis y-tied labels are placed on: a composed chart's is named, others use recharts' default. */
  yAxisId?: string;
  maxRows: number;
  ink: string;
  surface: string;
  onLayout: (strip: LabelStrip) => void;
}) {
  const xScale = useXAxisScale();
  const yScale = useYAxisScale(yAxisId);
  // A combo's highlight on a right-axis series; undefined without that axis.
  const rightScale = useYAxisScale('right');
  const plot = usePlotArea();

  const byKey = new Map(labels.map((l) => [l.key, l]));
  const xItems: XLabelInput[] = [];
  const yItems: YLabelInput[] = [];
  if (xScale && yScale && plot) {
    for (const l of labels) {
      if (l.axis === 'x') {
        const xs = l.at.map((v) => xScale(v, { position: 'middle' }) ?? NaN);
        xItems.push({ key: l.key, x: (Math.min(...xs) + Math.max(...xs)) / 2, label: l.label ?? '', kind: l.kind });
      } else {
        const y = yScale(l.at[0]) ?? NaN;
        // Just above a line; just inside the top of a band.
        yItems.push({ key: l.key, y: l.inside ? y + 12 : y - 4, label: l.label ?? '' });
      }
    }
  }
  const plotBox = plot ? { left: plot.x, right: plot.x + plot.width, top: plot.y, bottom: plot.y + plot.height } : null;
  const xLayout = plotBox ? layoutXLabels(xItems, plotBox, { maxRows, width: measureTextWidth }) : null;
  const yPlaced = plotBox ? layoutYLabels(yItems, plotBox, measureTextWidth) : [];

  // The x positions don't depend on the strip's height, so reporting it
  // settles after one pass.
  const rows = xLayout?.rows ?? 0;
  const notesKey = JSON.stringify(xLayout?.notes.map((n) => [n.marker, n.label]) ?? []);
  useEffect(() => {
    onLayout({ rows, notes: (JSON.parse(notesKey) as [number, string][]).map(([marker, label]) => ({ marker, label })) });
  }, [rows, notesKey, onLayout]);

  if (!plot || !xLayout) return null;
  const chip = (key: string, left: number, baseline: number, w: number, marker?: boolean) => (
    <rect
      key={`${key}-chip`}
      x={left - 2}
      y={baseline - 10}
      width={w + 4}
      height={13}
      rx={marker ? 6.5 : 2}
      fill={surface}
      fillOpacity={0.9}
      stroke={marker ? ink : 'none'}
      strokeOpacity={0.5}
    />
  );
  const leftOf = (x: number, w: number, anchor: 'start' | 'middle' | 'end') =>
    anchor === 'start' ? x : anchor === 'end' ? x - w : x - w / 2;

  return (
    <ZIndexLayer zIndex={DefaultZIndexes.label}>
      <g>
        {/* Connectors first, so no label's line runs over another's chip. */}
        {xLayout.labels.map((p) => {
          const source = byKey.get(p.key);
          if (source?.axis !== 'x') return null;
          const lineX = xItems.find((i) => i.key === p.key)?.x ?? p.x;
          const baseline = plot.y - 4 - p.row * LABEL_ROW;
          if (source.point) {
            const scale = source.point.yAxisId === 'right' ? rightScale : yScale;
            const pointY = (scale?.(source.point.y) ?? NaN) - source.point.gap;
            if (!Number.isFinite(pointY) || pointY <= baseline + 3) return null;
            return <line key={`${p.key}-connector`} x1={lineX} x2={lineX} y1={baseline + 3} y2={pointY} stroke={ink} strokeDasharray="2 3" />;
          }
          if (!source.connector || p.row === 0) return null;
          return <line key={`${p.key}-connector`} x1={lineX} x2={lineX} y1={plot.y} y2={baseline + 3} stroke={ink} strokeDasharray="2 3" />;
        })}
        {xLayout.labels.map((p) => {
          const full = byKey.get(p.key)?.label ?? '';
          const baseline = plot.y - 4 - p.row * LABEL_ROW;
          return (
            <g key={p.key}>
              {(p.marker !== undefined || p.text !== full) && <title>{full}</title>}
              {chip(p.key, leftOf(p.x, p.width, p.anchor), baseline, p.width, p.marker !== undefined)}
              <text x={p.x} y={baseline} textAnchor={p.anchor} fontSize={11} fill={ink}>
                {p.text}
              </text>
            </g>
          );
        })}
        {yPlaced.map((p) => {
          const full = byKey.get(p.key)?.label ?? '';
          return (
            <g key={p.key}>
              {p.text !== full && <title>{full}</title>}
              {chip(p.key, p.x - p.width, p.y, p.width)}
              <text x={p.x} y={p.y} textAnchor="end" fontSize={11} fill={ink}>
                {p.text}
              </text>
            </g>
          );
        })}
      </g>
    </ZIndexLayer>
  );
}
