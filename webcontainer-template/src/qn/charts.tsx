import React from 'react';
import {
  Area,
  AreaChart as RAreaChart,
  Bar,
  BarChart as RBarChart,
  CartesianGrid,
  Cell,
  Legend,
  Line,
  LineChart as RLineChart,
  Pie,
  PieChart,
  ReferenceLine,
  ResponsiveContainer,
  Tooltip,
  XAxis,
  YAxis,
} from 'recharts';
import { fmt, parseDate, type Formatter } from './format';
import { cn, humanize } from './ui';

/** Series colors, driven by the theme tokens so charts follow light/dark. */
export const palette = [1, 2, 3, 4, 5, 6].map((i) => 'var(--qn-chart-' + i + ')');

type Row = Record<string, unknown>;

interface BaseChartProps {
  data: Row[] | undefined;
  /** Category / time key for the x-axis. */
  x: string;
  /** One or more numeric series keys. */
  y: string | string[];
  height?: number;
  /** Value formatter for the y-axis and tooltip. */
  format?: Formatter;
  /** x-axis tick formatter; defaults to a short date when values look like dates. */
  xFormat?: Formatter;
  /** Display names for series keys. */
  labels?: Record<string, string>;
  colors?: string[];
  legend?: boolean;
  className?: string;
  /** Story markers on the x-axis: launches, campaigns, pricing changes. `x` must match a data value. */
  annotations?: Array<{ x: string | number; label: string }>;
  /** A goal line, e.g. { y: 1000000, label: 'Q3 target' }. */
  target?: { y: number; label?: string };
  /** The series the story is about: drawn in the accent color, the rest muted. */
  highlight?: string;
}

const MUTED = 'color-mix(in oklch, var(--qn-muted-foreground) 40%, transparent)';

/** Series color, honoring `highlight` (focus one series, mute the others). */
function seriesColor(key: string, i: number, colors: string[], highlight?: string): string {
  if (!highlight) return colors[i % colors.length];
  return key === highlight ? colors[0] : MUTED;
}

/** ReferenceLines for annotations + target (arrays, not fragments: Recharts scans direct children). */
function overlays(annotations: BaseChartProps['annotations'], target: BaseChartProps['target'], format: Formatter) {
  const lines: React.ReactElement[] = [];
  for (const a of annotations ?? []) {
    lines.push(
      <ReferenceLine
        key={'a-' + a.x}
        x={a.x}
        stroke="color-mix(in oklch, var(--qn-foreground) 35%, transparent)"
        strokeDasharray="3 3"
        label={{ value: a.label, position: 'insideTopLeft', fill: 'color-mix(in oklch, var(--qn-foreground) 70%, transparent)', fontSize: 11 }}
      />,
    );
  }
  if (target) {
    lines.push(
      <ReferenceLine
        key="target"
        y={target.y}
        stroke="color-mix(in oklch, var(--qn-foreground) 45%, transparent)"
        strokeDasharray="6 4"
        label={{ value: target.label ?? 'Target ' + format(target.y), position: 'insideTopRight', fill: 'color-mix(in oklch, var(--qn-foreground) 70%, transparent)', fontSize: 11 }}
      />,
    );
  }
  return lines;
}

function series(y: string | string[]) {
  return Array.isArray(y) ? y : [y];
}

function guessXFormat(data: Row[] | undefined, x: string): Formatter {
  const sample = data?.[0]?.[x];
  if (typeof sample === 'string' && /^\d{4}-\d{2}-\d{2}/.test(sample)) {
    // Monthly data reads better as "Jan 25"; daily as "Jan 5".
    const second = data?.[1]?.[x];
    const monthly = typeof second === 'string' && Math.abs(parseDate(second).getTime() - parseDate(sample).getTime()) > 20 * 86400000;
    return (v) => fmt.date(v, monthly ? 'month' : 'day');
  }
  return (v) => String(v ?? '');
}

const axisProps = {
  stroke: 'var(--qn-muted-foreground)',
  fontSize: 11,
  tickLine: false,
  axisLine: false,
} as const;

function ChartTooltip({ active, payload, label, format, xFormat, labels }: {
  active?: boolean;
  payload?: Array<{ dataKey: string; value: unknown; color: string }>;
  label?: unknown;
  format: Formatter;
  xFormat: Formatter;
  labels?: Record<string, string>;
}) {
  if (!active || !payload?.length) return null;
  return (
    <div className="rounded-lg border bg-card/95 px-3 py-2 text-xs shadow-lg backdrop-blur">
      <p className="mb-1 font-medium">{xFormat(label)}</p>
      {payload.map((p) => (
        <div key={p.dataKey} className="flex items-center gap-2">
          <span className="size-2 rounded-full" style={{ background: p.color }} />
          <span className="text-muted-foreground">{labels?.[p.dataKey] ?? humanize(p.dataKey)}</span>
          <span className="ml-auto pl-3 font-medium tabular">{format(p.value)}</span>
        </div>
      ))}
    </div>
  );
}

function Frame({ height, className, children }: { height: number; className?: string; children: React.ReactElement }) {
  return (
    <div className={cn('w-full', className)} style={{ height }}>
      <ResponsiveContainer width="100%" height="100%">
        {children}
      </ResponsiveContainer>
    </div>
  );
}

export function LineChart({ data, x, y, height = 260, format = fmt.compact, xFormat, labels, colors = palette, legend, className, annotations, target, highlight }: BaseChartProps) {
  const xf = xFormat ?? guessXFormat(data, x);
  const keys = series(y);
  return (
    <Frame height={height} className={className}>
      <RLineChart data={data ?? []} margin={{ top: 8, right: 8, bottom: 0, left: -8 }}>
        <CartesianGrid vertical={false} stroke="var(--qn-border)" strokeDasharray="3 3" />
        <XAxis dataKey={x} tickFormatter={xf} {...axisProps} minTickGap={24} />
        <YAxis tickFormatter={format} {...axisProps} width={56} />
        <Tooltip content={<ChartTooltip format={format} xFormat={xf} labels={labels} />} />
        {(legend ?? keys.length > 1) && <Legend formatter={(k: string) => labels?.[k] ?? humanize(k)} iconType="circle" iconSize={8} wrapperStyle={{ fontSize: 12 }} />}
        {overlays(annotations, target, format)}
        {keys.map((k, i) => (
          <Line key={k} type="monotone" dataKey={k} stroke={seriesColor(k, i, colors, highlight)} strokeWidth={highlight === k ? 3 : 2} dot={false} activeDot={{ r: 4 }} />
        ))}
      </RLineChart>
    </Frame>
  );
}

export function AreaChart({ data, x, y, height = 260, format = fmt.compact, xFormat, labels, colors = palette, legend, stacked, className, annotations, target, highlight }: BaseChartProps & { stacked?: boolean }) {
  const xf = xFormat ?? guessXFormat(data, x);
  const keys = series(y);
  const gid = React.useId().replace(/:/g, '');
  return (
    <Frame height={height} className={className}>
      <RAreaChart data={data ?? []} margin={{ top: 8, right: 8, bottom: 0, left: -8 }}>
        <defs>
          {keys.map((k, i) => (
            <linearGradient key={k} id={gid + i} x1="0" y1="0" x2="0" y2="1">
              <stop offset="0%" stopColor={seriesColor(k, i, colors, highlight)} stopOpacity={0.35} />
              <stop offset="100%" stopColor={seriesColor(k, i, colors, highlight)} stopOpacity={0} />
            </linearGradient>
          ))}
        </defs>
        <CartesianGrid vertical={false} stroke="var(--qn-border)" strokeDasharray="3 3" />
        <XAxis dataKey={x} tickFormatter={xf} {...axisProps} minTickGap={24} />
        <YAxis tickFormatter={format} {...axisProps} width={56} />
        <Tooltip content={<ChartTooltip format={format} xFormat={xf} labels={labels} />} />
        {(legend ?? keys.length > 1) && <Legend formatter={(k: string) => labels?.[k] ?? humanize(k)} iconType="circle" iconSize={8} wrapperStyle={{ fontSize: 12 }} />}
        {overlays(annotations, target, format)}
        {keys.map((k, i) => (
          <Area
            key={k}
            type="monotone"
            dataKey={k}
            stackId={stacked ? 'a' : undefined}
            stroke={seriesColor(k, i, colors, highlight)}
            strokeWidth={2}
            fill={'url(#' + gid + i + ')'}
          />
        ))}
      </RAreaChart>
    </Frame>
  );
}

export function BarChart({
  data,
  x,
  y,
  height = 260,
  format = fmt.compact,
  xFormat,
  labels,
  colors = palette,
  legend,
  stacked,
  horizontal,
  className,
  annotations,
  target,
  highlight,
}: BaseChartProps & { stacked?: boolean; horizontal?: boolean }) {
  const xf = xFormat ?? guessXFormat(data, x);
  const keys = series(y);
  return (
    <Frame height={height} className={className}>
      <RBarChart data={data ?? []} layout={horizontal ? 'vertical' : 'horizontal'} margin={{ top: 8, right: 8, bottom: 0, left: horizontal ? 8 : -8 }}>
        <CartesianGrid vertical={!!horizontal} horizontal={!horizontal} stroke="var(--qn-border)" strokeDasharray="3 3" />
        {horizontal ? (
          <>
            <XAxis type="number" tickFormatter={format} {...axisProps} />
            <YAxis type="category" dataKey={x} tickFormatter={xf} {...axisProps} width={120} />
          </>
        ) : (
          <>
            <XAxis dataKey={x} tickFormatter={xf} {...axisProps} minTickGap={12} />
            <YAxis tickFormatter={format} {...axisProps} width={56} />
          </>
        )}
        <Tooltip cursor={{ fill: 'color-mix(in oklch, var(--qn-muted) 60%, transparent)' }} content={<ChartTooltip format={format} xFormat={xf} labels={labels} />} />
        {(legend ?? keys.length > 1) && <Legend formatter={(k: string) => labels?.[k] ?? humanize(k)} iconType="circle" iconSize={8} wrapperStyle={{ fontSize: 12 }} />}
        {!horizontal && overlays(annotations, target, format)}
        {keys.map((k, i) => (
          <Bar key={k} dataKey={k} stackId={stacked ? 'a' : undefined} fill={seriesColor(k, i, colors, highlight)} radius={stacked ? 0 : horizontal ? [0, 4, 4, 0] : [4, 4, 0, 0]} maxBarSize={48} />
        ))}
      </RBarChart>
    </Frame>
  );
}

export function DonutChart({
  data,
  name,
  value,
  height = 240,
  format = fmt.compact,
  colors = palette,
  centerLabel,
  className,
}: {
  data: Row[] | undefined;
  name: string;
  value: string;
  height?: number;
  format?: Formatter;
  colors?: string[];
  centerLabel?: React.ReactNode;
  className?: string;
}) {
  const total = (data ?? []).reduce((s, r) => s + (Number(r[value]) || 0), 0);
  return (
    <div className={cn('flex items-center gap-6', className)}>
      <div className="relative shrink-0" style={{ width: height, height }}>
        <ResponsiveContainer width="100%" height="100%">
          <PieChart>
            <Pie data={data ?? []} dataKey={value} nameKey={name} innerRadius="62%" outerRadius="100%" paddingAngle={2} stroke="none">
              {(data ?? []).map((_, i) => (
                <Cell key={i} fill={colors[i % colors.length]} />
              ))}
            </Pie>
            <Tooltip formatter={(v: unknown) => format(v)} contentStyle={{ borderRadius: 8, fontSize: 12 }} />
          </PieChart>
        </ResponsiveContainer>
        <div className="pointer-events-none absolute inset-0 grid place-items-center text-center">
          <div>
            <p className="text-xl font-semibold tabular">{format(total)}</p>
            <p className="text-[11px] text-muted-foreground">{centerLabel ?? 'Total'}</p>
          </div>
        </div>
      </div>
      <ul className="min-w-0 flex-1 space-y-1.5 text-xs">
        {(data ?? []).map((r, i) => (
          <li key={i} className="flex items-center gap-2">
            <span className="size-2 shrink-0 rounded-full" style={{ background: colors[i % colors.length] }} />
            <span className="truncate text-muted-foreground">{String(r[name])}</span>
            <span className="ml-auto font-medium tabular">{format(r[value])}</span>
            <span className="w-10 text-right text-muted-foreground tabular">{total ? fmt.percent(Number(r[value]) / total, { digits: 0 }) : ''}</span>
          </li>
        ))}
      </ul>
    </div>
  );
}

/** Tiny inline trend line for Stat tiles. */
export function Sparkline({ data, y, height = 36, color = palette[0] }: { data: Row[] | undefined; y: string; height?: number; color?: string }) {
  const gid = React.useId().replace(/:/g, '');
  return (
    <div style={{ height }} className="w-full">
      <ResponsiveContainer width="100%" height="100%">
        <RAreaChart data={data ?? []} margin={{ top: 2, right: 0, bottom: 0, left: 0 }}>
          <defs>
            <linearGradient id={gid} x1="0" y1="0" x2="0" y2="1">
              <stop offset="0%" stopColor={color} stopOpacity={0.3} />
              <stop offset="100%" stopColor={color} stopOpacity={0} />
            </linearGradient>
          </defs>
          <Area type="monotone" dataKey={y} stroke={color} strokeWidth={1.5} fill={'url(#' + gid + ')'} isAnimationActive={false} />
        </RAreaChart>
      </ResponsiveContainer>
    </div>
  );
}
