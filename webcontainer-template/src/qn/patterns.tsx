import React, { useEffect } from 'react';
import { ArrowDownRight, ArrowUpRight, Info, Lightbulb, AlertTriangle, CheckCircle2, X } from 'lucide-react';
import { fmt, type Formatter } from './format';
import { Card, CardHeader, CardContent, Skeleton, ErrorState, EmptyState, cn } from './ui';
import type { UseQueryState } from './hooks';

/**
 * Higher-level patterns. Prefer these over hand-rolling: they bake in the
 * loading / error / empty states and the spacing rules from the design guide.
 */

// ─── Data-bound card ────────────────────────────────────────────────────────

/**
 * A card bound to a `useQuery` result. Renders a skeleton sized like the
 * content while loading, ErrorState with retry on failure, EmptyState on zero
 * rows, and `children(rows)` otherwise.
 *
 *   <ChartCard title="ARR" description="Month-end, last 12 months" query={trend} height={280}>
 *     {(rows) => <AreaChart data={rows} x="month" y="arr" format={fmt.currency} />}
 *   </ChartCard>
 */
export function ChartCard<Row>({
  title,
  description,
  actions,
  query,
  height = 260,
  empty = 'No data for this selection',
  footer,
  className,
  children,
}: {
  title: React.ReactNode;
  description?: React.ReactNode;
  actions?: React.ReactNode;
  query: Pick<UseQueryState<Row>, 'data' | 'loading' | 'error' | 'refetch' | 'truncated'>;
  height?: number;
  empty?: React.ReactNode;
  footer?: React.ReactNode;
  className?: string;
  children: (rows: Row[]) => React.ReactNode;
}) {
  const { data, loading, error, refetch, truncated } = query;
  return (
    <Card className={className}>
      <CardHeader title={title} description={description} actions={actions} />
      <CardContent>
        {error ? (
          <ErrorState error={error} onRetry={refetch} />
        ) : loading && !data ? (
          <Skeleton className="w-full" style={{ height }} />
        ) : !data?.length ? (
          <div style={{ minHeight: height }} className="grid place-items-center">
            <EmptyState title={empty} />
          </div>
        ) : (
          <div className={cn('transition-opacity', loading && 'opacity-60')}>{children(data)}</div>
        )}
        {truncated && <p className="mt-2 text-[11px] text-muted-foreground">Showing the first 5,000 rows.</p>}
        {footer && <div className="mt-3 border-t pt-3 text-xs text-muted-foreground">{footer}</div>}
      </CardContent>
    </Card>
  );
}

// ─── Toolbar ────────────────────────────────────────────────────────────────

/** Filter bar under the page header: controls left, meta (counts, freshness) right. */
export function Toolbar({ children, meta, className }: { children: React.ReactNode; meta?: React.ReactNode; className?: string }) {
  return (
    <div className={cn('flex flex-wrap items-center gap-2', className)}>
      {children}
      {meta && <div className="ml-auto text-xs text-muted-foreground">{meta}</div>}
    </div>
  );
}

// ─── BarList ────────────────────────────────────────────────────────────────

/**
 * Ranked list with inline bars — the right choice for "top N" and for
 * signed movements (bridges, drivers). Bars scale to the largest |value|;
 * negative values render in danger, positive in success when `signed`.
 */
export function BarList<Row extends Record<string, unknown>>({
  data,
  name,
  value,
  format = fmt.compact,
  signed,
  limit = 10,
  onSelect,
  className,
}: {
  data: Row[] | undefined;
  name: keyof Row & string;
  value: keyof Row & string;
  format?: Formatter;
  signed?: boolean;
  limit?: number;
  onSelect?: (row: Row) => void;
  className?: string;
}) {
  const rows = (data ?? []).slice(0, limit);
  const max = Math.max(1, ...rows.map((r) => Math.abs(Number(r[value]) || 0)));
  return (
    <ul className={cn('space-y-2.5', className)}>
      {rows.map((r, i) => {
        const v = Number(r[value]) || 0;
        const neg = v < 0;
        return (
          <li key={i}>
            <button
              disabled={!onSelect}
              onClick={() => onSelect?.(r)}
              className={cn('group block w-full text-left', onSelect && 'cursor-pointer')}
            >
              <div className="mb-1 flex items-baseline justify-between gap-3 text-sm">
                <span className={cn('truncate', onSelect && 'group-hover:text-brand')}>{String(r[name] ?? '—')}</span>
                <span className={cn('shrink-0 font-medium tabular', signed && (neg ? 'text-danger' : 'text-success'))}>
                  {signedLabel(format(v), signed && v > 0)}
                </span>
              </div>
              <div className="h-1.5 w-full overflow-hidden rounded-full bg-muted">
                <div
                  className={cn('h-full rounded-full transition-[width] duration-500', signed ? (neg ? 'bg-danger/80' : 'bg-success/80') : 'bg-chart-1')}
                  style={{ width: (Math.abs(v) / max) * 100 + '%' }}
                />
              </div>
            </button>
          </li>
        );
      })}
    </ul>
  );
}

/** Prefix "+" for positive signed values unless the formatter already did. */
function signedLabel(text: string, positive: boolean | undefined): string {
  return positive && !text.startsWith('+') ? '+' + text : text;
}

// ─── Delta / KeyValue / Callout ─────────────────────────────────────────────

/** Inline signed change, colored by direction. `value` is a ratio unless `absolute`. */
export function Delta({ value, invert, absolute, format, className }: { value: number | null | undefined; invert?: boolean; absolute?: boolean; format?: Formatter; className?: string }) {
  if (value === null || value === undefined || Number.isNaN(value)) return <span className="text-muted-foreground">—</span>;
  const good = invert ? value < 0 : value > 0;
  const bad = invert ? value > 0 : value < 0;
  const text = absolute ? signedLabel((format ?? fmt.compact)(value), value > 0) : fmt.delta(value);
  return (
    <span className={cn('inline-flex items-center gap-0.5 font-medium tabular', good && 'text-success', bad && 'text-danger', !good && !bad && 'text-muted-foreground', className)}>
      {value > 0 ? <ArrowUpRight className="size-3.5" /> : value < 0 ? <ArrowDownRight className="size-3.5" /> : null}
      {text}
    </span>
  );
}

/** Label/value grid for profiles and detail panels. */
export function KeyValue({ items, cols = 2, className }: { items: Array<{ label: React.ReactNode; value: React.ReactNode }>; cols?: 1 | 2 | 3; className?: string }) {
  return (
    <dl className={cn('grid gap-x-6 gap-y-3', { 1: 'grid-cols-1', 2: 'grid-cols-2', 3: 'grid-cols-2 sm:grid-cols-3' }[cols], className)}>
      {items.map((it, i) => (
        <div key={i} className="min-w-0">
          <dt className="text-xs text-muted-foreground">{it.label}</dt>
          <dd className="mt-0.5 truncate text-sm font-medium tabular">{it.value}</dd>
        </div>
      ))}
    </dl>
  );
}

/** A highlighted note: AI takeaways, caveats, definitions. */
export function Callout({ tone = 'info', title, children, className }: { tone?: 'info' | 'insight' | 'warning' | 'success'; title?: React.ReactNode; children: React.ReactNode; className?: string }) {
  const Icon = { info: Info, insight: Lightbulb, warning: AlertTriangle, success: CheckCircle2 }[tone];
  return (
    <div
      className={cn(
        'flex gap-3 rounded-lg border px-4 py-3 text-sm',
        {
          info: 'bg-muted/50',
          insight: 'border-brand/20 bg-brand/5',
          warning: 'border-warning/30 bg-warning/10',
          success: 'border-success/25 bg-success/5',
        }[tone],
        className,
      )}
    >
      <Icon className={cn('mt-0.5 size-4 shrink-0', { info: 'text-muted-foreground', insight: 'text-brand', warning: 'text-warning', success: 'text-success' }[tone])} />
      <div className="min-w-0 space-y-0.5">
        {title && <p className="font-medium">{title}</p>}
        <div className="text-muted-foreground">{children}</div>
      </div>
    </div>
  );
}

// ─── Sheet ──────────────────────────────────────────────────────────────────

/**
 * Right-side detail drawer for drill-downs (row click → Sheet). Closes on
 * Escape and backdrop click; full-width on phones.
 */
export function Sheet({
  open,
  onClose,
  title,
  description,
  children,
  width = 480,
}: {
  open: boolean;
  onClose: () => void;
  title?: React.ReactNode;
  description?: React.ReactNode;
  children: React.ReactNode;
  width?: number;
}) {
  useEffect(() => {
    if (!open) return;
    const onKey = (e: KeyboardEvent) => e.key === 'Escape' && onClose();
    window.addEventListener('keydown', onKey);
    return () => window.removeEventListener('keydown', onKey);
  }, [open, onClose]);

  if (!open) return null;
  return (
    <div className="fixed inset-0 z-50">
      <div className="absolute inset-0 bg-foreground/20 backdrop-blur-[2px] animate-fade-in" onClick={onClose} />
      <aside
        className="absolute inset-y-0 right-0 flex w-full flex-col border-l bg-card shadow-2xl animate-fade-in"
        style={{ maxWidth: width }}
      >
        <header className="flex items-start gap-3 border-b px-5 py-4">
          <div className="min-w-0 flex-1">
            {title && <h2 className="truncate text-base font-semibold tracking-tight">{title}</h2>}
            {description && <p className="mt-0.5 text-xs text-muted-foreground">{description}</p>}
          </div>
          <button onClick={onClose} className="rounded-md p-1 text-muted-foreground hover:bg-accent hover:text-foreground" aria-label="Close">
            <X className="size-4" />
          </button>
        </header>
        <div className="min-h-0 flex-1 space-y-5 overflow-y-auto px-5 py-5">{children}</div>
      </aside>
    </div>
  );
}
