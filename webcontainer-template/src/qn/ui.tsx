import React, { useEffect, useMemo, useState } from 'react';
import clsx, { type ClassValue } from 'clsx';
import { AlertTriangle, ArrowDownRight, ArrowUpRight, ChevronDown, ChevronLeft, ChevronRight, ChevronsUpDown, ChevronUp, Inbox, Loader2, RotateCw, Search, Sparkles, Send, MessageSquare } from 'lucide-react';
import { fmt, type Formatter } from './format';
import { getContext, onBuildState, onContext, openInChat, type HostContext } from './bridge';
import { isBuilding, onHealthChange, setBuilding, setRenderError, SnapshotView } from './health';
import { applyThemeTokens } from './theme-tokens';
import { useAsk } from './hooks';

export function cn(...inputs: ClassValue[]) {
  return clsx(inputs);
}

// ─── Provider / error boundary ──────────────────────────────────────────────

/** Syncs the host theme onto <html>. Mounted by src/main.tsx. */
export function QnProvider({ children }: { children: React.ReactNode }) {
  useEffect(() => onBuildState(setBuilding), []);
  useEffect(() => {
    const apply = (ctx: HostContext) => {
      const root = document.documentElement;
      root.classList.toggle('dark', ctx.theme === 'dark');
      root.classList.toggle('vibe', ctx.theme === 'vibe');
      applyThemeTokens(root.style, ctx);
    };
    // The host answers our 'hello' before React mounts, so apply the context
    // that already arrived (as onBuildState replays the build state).
    apply(getContext());
    return onContext(apply);
  }, []);
  return <>{children}</>;
}

/**
 * Catches render errors. While the builder is still writing files it shows
 * the last good render instead (see ./health); after the build, the real
 * error. Retries after every hot update, since the next file often fixes it.
 */
export class ErrorBoundary extends React.Component<{ children: React.ReactNode }, { error: Error | null }> {
  state = { error: null as Error | null };
  private unsubs: Array<() => void> = [];
  static getDerivedStateFromError(error: Error) {
    return { error };
  }
  componentDidMount() {
    this.unsubs.push(onHealthChange(() => this.forceUpdate()));
    const hot = (import.meta as unknown as { hot?: { on: (e: string, cb: () => void) => void } }).hot;
    hot?.on('vite:afterUpdate', () => {
      if (this.state.error) {
        setRenderError(null);
        this.setState({ error: null });
      }
    });
  }
  componentWillUnmount() {
    this.unsubs.forEach((u) => u());
  }
  componentDidCatch(error: Error) {
    setRenderError(error);
    // Mid-build errors are expected; don't feed them to the host's error bar.
    if (!isBuilding()) console.error('[app] Render error:', error);
  }
  render() {
    if (this.state.error && isBuilding()) return <SnapshotView />;
    if (this.state.error) {
      return (
        <div className="min-h-screen grid place-items-center p-8">
          <ErrorState title="This app hit an error" error={this.state.error} onRetry={() => this.setState({ error: null })} />
        </div>
      );
    }
    return this.props.children;
  }
}

// ─── Layout ─────────────────────────────────────────────────────────────────

/** Full-page app shell: sticky glass header, soft brand glow, centered content. */
export function Page({
  title,
  subtitle,
  icon,
  actions,
  children,
  className,
  width = 'xl',
}: {
  title?: React.ReactNode;
  subtitle?: React.ReactNode;
  icon?: React.ReactNode;
  actions?: React.ReactNode;
  children: React.ReactNode;
  className?: string;
  width?: 'lg' | 'xl' | 'full';
}) {
  const max = width === 'lg' ? 'max-w-5xl' : width === 'xl' ? 'max-w-7xl' : 'max-w-none';
  return (
    <div className="min-h-screen">
      {(title || actions) && (
        <header className="sticky top-0 z-20 glass border-b">
          <div className={cn('mx-auto flex items-center gap-3 px-4 sm:px-6 py-3.5', max)}>
            {icon && (
              <div className="grid size-9 place-items-center rounded-lg bg-brand/10 text-brand ring-1 ring-brand/20">{icon}</div>
            )}
            <div className="min-w-0 flex-1">
              {title && <h1 className="truncate text-[15px] font-semibold tracking-tight">{title}</h1>}
              {subtitle && <p className="truncate text-xs text-muted-foreground">{subtitle}</p>}
            </div>
            {actions && <div className="flex shrink-0 items-center gap-2">{actions}</div>}
          </div>
        </header>
      )}
      <main className={cn('mx-auto px-4 sm:px-6 py-6 space-y-6 animate-fade-in', max, className)}>{children}</main>
    </div>
  );
}

export function Grid({ cols = 4, className, children }: { cols?: 1 | 2 | 3 | 4 | 5 | 6; className?: string; children: React.ReactNode }) {
  const map = {
    1: 'grid-cols-1',
    2: 'grid-cols-1 md:grid-cols-2',
    3: 'grid-cols-1 md:grid-cols-3',
    4: 'grid-cols-2 lg:grid-cols-4',
    5: 'grid-cols-2 lg:grid-cols-5',
    6: 'grid-cols-2 md:grid-cols-3 xl:grid-cols-6',
  } as const;
  return <div className={cn('grid gap-4', map[cols], className)}>{children}</div>;
}

export function Section({ title, description, actions, children, className }: { title?: React.ReactNode; description?: React.ReactNode; actions?: React.ReactNode; children: React.ReactNode; className?: string }) {
  return (
    <section className={cn('space-y-3', className)}>
      {(title || actions) && (
        <div className="flex items-end justify-between gap-3">
          <div>
            {title && <h2 className="text-sm font-semibold tracking-tight">{title}</h2>}
            {description && <p className="text-xs text-muted-foreground mt-0.5">{description}</p>}
          </div>
          {actions}
        </div>
      )}
      {children}
    </section>
  );
}

// ─── Card ───────────────────────────────────────────────────────────────────

export function Card({ className, children, interactive, ...rest }: React.HTMLAttributes<HTMLDivElement> & { interactive?: boolean }) {
  return (
    <div
      className={cn(
        // Same surface as query.new's shadcn Card.
        'rounded-xl border bg-card text-card-foreground shadow-sm',
        interactive && 'cursor-pointer transition-colors hover:bg-accent/50',
        className,
      )}
      {...rest}
    >
      {children}
    </div>
  );
}

export function CardHeader({ title, description, actions, className }: { title?: React.ReactNode; description?: React.ReactNode; actions?: React.ReactNode; className?: string }) {
  return (
    <div className={cn('flex items-start justify-between gap-3 px-5 pt-4', className)}>
      <div className="min-w-0">
        {title && <h3 className="text-sm font-medium tracking-tight">{title}</h3>}
        {description && <p className="mt-0.5 text-xs text-muted-foreground">{description}</p>}
      </div>
      {actions && <div className="flex shrink-0 items-center gap-1.5">{actions}</div>}
    </div>
  );
}

export function CardContent({ className, children }: { className?: string; children: React.ReactNode }) {
  return <div className={cn('px-5 pb-5 pt-3', className)}>{children}</div>;
}

// ─── Controls ───────────────────────────────────────────────────────────────

type ButtonProps = React.ButtonHTMLAttributes<HTMLButtonElement> & {
  variant?: 'default' | 'brand' | 'secondary' | 'outline' | 'ghost' | 'danger';
  size?: 'sm' | 'md' | 'lg' | 'icon';
  loading?: boolean;
  icon?: React.ReactNode;
};

export function Button({ variant = 'default', size = 'md', loading, icon, className, children, disabled, ...rest }: ButtonProps) {
  return (
    <button
      disabled={disabled || loading}
      className={cn(
        // Mirrors query.new's shadcn Button variants.
        'inline-flex items-center justify-center gap-1.5 whitespace-nowrap rounded-md font-medium transition-all outline-none',
        'focus-visible:ring-[3px] focus-visible:ring-ring/50 disabled:pointer-events-none disabled:opacity-50',
        {
          default: 'bg-primary text-primary-foreground hover:bg-primary/90',
          brand: 'bg-brand text-brand-foreground hover:bg-brand/90',
          secondary: 'bg-secondary text-secondary-foreground hover:bg-secondary/80',
          outline: 'border bg-background shadow-sm hover:bg-accent hover:text-accent-foreground',
          ghost: 'hover:bg-accent hover:text-accent-foreground',
          danger: 'bg-danger text-white hover:bg-danger/90',
        }[variant],
        { sm: 'h-8 px-2.5 text-xs', md: 'h-9 px-3.5 text-sm', lg: 'h-11 px-5 text-sm', icon: 'size-8' }[size],
        className,
      )}
      {...rest}
    >
      {loading ? <Loader2 className="size-3.5 animate-spin" /> : icon}
      {children}
    </button>
  );
}

export function Input({ className, icon, ...rest }: React.InputHTMLAttributes<HTMLInputElement> & { icon?: React.ReactNode }) {
  return (
    <div className="relative w-full">
      {icon && <div className="pointer-events-none absolute left-2.5 top-1/2 -translate-y-1/2 text-muted-foreground [&>svg]:size-4">{icon}</div>}
      <input
        className={cn(
          'h-9 w-full rounded-md border border-input bg-card px-3 text-sm shadow-sm transition-colors',
          'placeholder:text-muted-foreground focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring/40 focus-visible:border-ring',
          icon && 'pl-8',
          className,
        )}
        {...rest}
      />
    </div>
  );
}

export function Textarea({ className, ...rest }: React.TextareaHTMLAttributes<HTMLTextAreaElement>) {
  return (
    <textarea
      className={cn(
        'w-full rounded-md border border-input bg-card px-3 py-2 text-sm shadow-sm placeholder:text-muted-foreground',
        'focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring/40 focus-visible:border-ring',
        className,
      )}
      {...rest}
    />
  );
}

export function Select<T extends string>({
  value,
  onChange,
  options,
  className,
  label,
}: {
  value: T;
  onChange: (v: T) => void;
  options: Array<T | { value: T; label: string }>;
  className?: string;
  label?: string;
}) {
  return (
    <div className={cn('relative inline-flex items-center', className)}>
      {label && <span className="mr-2 text-xs text-muted-foreground">{label}</span>}
      <select
        value={value}
        onChange={(e) => onChange(e.target.value as T)}
        className="h-9 appearance-none rounded-md border border-input bg-card pl-3 pr-8 text-sm shadow-sm focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring/40"
      >
        {options.map((o) => {
          const opt = typeof o === 'string' ? { value: o, label: o } : o;
          return (
            <option key={opt.value} value={opt.value}>
              {opt.label}
            </option>
          );
        })}
      </select>
      <ChevronDown className="pointer-events-none absolute right-2.5 size-4 text-muted-foreground" />
    </div>
  );
}

/** Pill-style segmented control, e.g. for date ranges (7D / 30D / 90D). */
export function Segmented<T extends string>({
  value,
  onChange,
  options,
  className,
}: {
  value: T;
  onChange: (v: T) => void;
  options: Array<T | { value: T; label: React.ReactNode }>;
  className?: string;
}) {
  return (
    <div className={cn('inline-flex rounded-lg bg-muted p-[3px]', className)}>
      {options.map((o) => {
        const opt = typeof o === 'string' ? { value: o, label: o } : o;
        const active = opt.value === value;
        return (
          <button
            key={opt.value}
            onClick={() => onChange(opt.value)}
            className={cn(
              'rounded-md px-2.5 py-1 text-xs font-medium transition-all',
              active ? 'bg-background text-foreground shadow-sm' : 'text-foreground/60 hover:text-foreground',
            )}
          >
            {opt.label}
          </button>
        );
      })}
    </div>
  );
}

export function Tabs<T extends string>({
  value,
  onChange,
  tabs,
  className,
}: {
  value: T;
  onChange: (v: T) => void;
  tabs: Array<{ id: T; label: React.ReactNode; count?: number }>;
  className?: string;
}) {
  return (
    <div className={cn('flex gap-1 border-b', className)}>
      {tabs.map((t) => (
        <button
          key={t.id}
          onClick={() => onChange(t.id)}
          className={cn(
            '-mb-px border-b-2 px-3 py-2 text-sm font-medium transition-colors',
            t.id === value ? 'border-brand text-foreground' : 'border-transparent text-muted-foreground hover:text-foreground',
          )}
        >
          {t.label}
          {t.count !== undefined && <span className="ml-1.5 rounded-full bg-muted px-1.5 py-0.5 text-[10px] tabular">{t.count}</span>}
        </button>
      ))}
    </div>
  );
}

export function Badge({ tone = 'neutral', className, children }: { tone?: 'neutral' | 'brand' | 'success' | 'warning' | 'danger'; className?: string; children: React.ReactNode }) {
  return (
    <span
      className={cn(
        'inline-flex items-center gap-1 rounded-full px-2 py-0.5 text-[11px] font-medium ring-1 ring-inset',
        {
          neutral: 'bg-muted text-muted-foreground ring-border',
          brand: 'bg-brand/10 text-brand ring-brand/20',
          success: 'bg-success/10 text-success ring-success/25',
          warning: 'bg-warning/15 text-foreground ring-warning/30',
          danger: 'bg-danger/10 text-danger ring-danger/25',
        }[tone],
        className,
      )}
    >
      {children}
    </span>
  );
}

// ─── Feedback states ────────────────────────────────────────────────────────

export function Skeleton({ className, style }: { className?: string; style?: React.CSSProperties }) {
  return (
    <div className={cn('relative overflow-hidden rounded-md bg-muted', className)} style={style}>
      <div className="absolute inset-0 -translate-x-full animate-shimmer bg-gradient-to-r from-transparent via-foreground/5 to-transparent" />
    </div>
  );
}

export function Spinner({ className }: { className?: string }) {
  return <Loader2 className={cn('size-4 animate-spin text-muted-foreground', className)} />;
}

export function EmptyState({ icon, title, description, action, className }: { icon?: React.ReactNode; title: React.ReactNode; description?: React.ReactNode; action?: React.ReactNode; className?: string }) {
  return (
    <div className={cn('flex flex-col items-center justify-center gap-2 py-12 text-center', className)}>
      <div className="grid size-10 place-items-center rounded-full bg-muted text-muted-foreground [&>svg]:size-5">{icon ?? <Inbox />}</div>
      <p className="text-sm font-medium">{title}</p>
      {description && <p className="max-w-sm text-xs text-muted-foreground">{description}</p>}
      {action && <div className="mt-2">{action}</div>}
    </div>
  );
}

export function ErrorState({ title = 'Something went wrong', error, onRetry, className }: { title?: string; error?: Error | string | null; onRetry?: () => void; className?: string }) {
  const message = typeof error === 'string' ? error : error?.message;
  return (
    <div className={cn('flex flex-col items-center gap-2 rounded-lg border border-danger/20 bg-danger/5 px-6 py-8 text-center', className)}>
      <AlertTriangle className="size-5 text-danger" />
      <p className="text-sm font-medium">{title}</p>
      {message && <p className="max-w-md break-words font-mono text-xs text-muted-foreground">{message}</p>}
      {onRetry && (
        <Button size="sm" variant="outline" icon={<RotateCw className="size-3.5" />} onClick={onRetry} className="mt-1">
          Retry
        </Button>
      )}
    </div>
  );
}

// ─── Stat / KPI ─────────────────────────────────────────────────────────────

/**
 * KPI tile. `delta` is a ratio (0.12 = +12%); `invert` flips good/bad colors
 * for metrics where down is good (churn, cost).
 */
export function Stat({
  label,
  value,
  format = fmt.auto,
  delta,
  deltaLabel = 'vs prior period',
  invert,
  icon,
  loading,
  hint,
  children,
  className,
}: {
  label: React.ReactNode;
  value: unknown;
  format?: Formatter;
  delta?: number | null;
  deltaLabel?: string;
  invert?: boolean;
  icon?: React.ReactNode;
  loading?: boolean;
  hint?: React.ReactNode;
  /** Slot for a Sparkline under the number. */
  children?: React.ReactNode;
  className?: string;
}) {
  const good = delta !== undefined && delta !== null && (invert ? delta < 0 : delta > 0);
  const bad = delta !== undefined && delta !== null && (invert ? delta > 0 : delta < 0);
  return (
    <Card className={cn('p-4', className)}>
      <div className="flex items-center justify-between gap-2">
        <p className="text-xs font-medium text-muted-foreground">{label}</p>
        {icon && <div className="text-muted-foreground [&>svg]:size-4">{icon}</div>}
      </div>
      {loading ? (
        <Skeleton className="mt-2 h-8 w-28" />
      ) : (
        <p className="mt-1.5 text-2xl font-semibold tracking-tight tabular">{format(value)}</p>
      )}
      {delta !== undefined && delta !== null && !loading && (
        <div className="mt-1 flex items-center gap-1.5 text-xs">
          <span className={cn('inline-flex items-center gap-0.5 font-medium', good && 'text-success', bad && 'text-danger', !good && !bad && 'text-muted-foreground')}>
            {delta > 0 ? <ArrowUpRight className="size-3.5" /> : delta < 0 ? <ArrowDownRight className="size-3.5" /> : null}
            {fmt.delta(delta)}
          </span>
          <span className="text-muted-foreground">{deltaLabel}</span>
        </div>
      )}
      {hint && !loading && <p className="mt-1 text-xs text-muted-foreground">{hint}</p>}
      {children && <div className="mt-3">{children}</div>}
    </Card>
  );
}

// ─── DataTable ──────────────────────────────────────────────────────────────

export interface Column<Row> {
  key: keyof Row & string;
  label?: React.ReactNode;
  format?: Formatter;
  align?: 'left' | 'right';
  /**
   * Custom cell renderer; wins over `format`. Called with the row:
   * `render: (row) => …`. A two-argument function is called as
   * `(value, row)` instead — the other common table convention.
   */
  render?: ((row: Row) => React.ReactNode) | ((value: unknown, row: Row) => React.ReactNode);
  width?: string;
}

/**
 * Sortable, searchable, paginated table. Columns default to every key of the
 * first row, numbers right-aligned.
 */
export function DataTable<Row extends Record<string, unknown>>({
  rows,
  columns,
  pageSize = 12,
  searchable = true,
  loading,
  onRowClick,
  className,
  empty = 'No rows',
}: {
  rows: Row[] | undefined;
  columns?: Column<Row>[];
  pageSize?: number;
  searchable?: boolean;
  loading?: boolean;
  onRowClick?: (row: Row) => void;
  className?: string;
  empty?: React.ReactNode;
}) {
  const [query, setQuery] = useState('');
  const [sort, setSort] = useState<{ key: string; dir: 1 | -1 } | null>(null);
  const [page, setPage] = useState(0);

  const cols: Column<Row>[] = useMemo(() => {
    if (columns) return columns;
    const first = rows?.[0];
    if (!first) return [];
    return Object.keys(first).map((k) => ({ key: k as keyof Row & string, align: typeof first[k] === 'number' ? 'right' : 'left' }));
  }, [columns, rows]);

  const filtered = useMemo(() => {
    let out = rows ?? [];
    if (query) {
      const q = query.toLowerCase();
      out = out.filter((r) => cols.some((c) => String(r[c.key] ?? '').toLowerCase().includes(q)));
    }
    if (sort) {
      out = [...out].sort((a, b) => {
        const av = a[sort.key];
        const bv = b[sort.key];
        if (av === bv) return 0;
        if (av === null || av === undefined) return 1;
        if (bv === null || bv === undefined) return -1;
        return (av < bv ? -1 : 1) * sort.dir;
      });
    }
    return out;
  }, [rows, query, sort, cols]);

  useEffect(() => setPage(0), [query, rows]);
  const pages = Math.max(1, Math.ceil(filtered.length / pageSize));
  const visible = filtered.slice(page * pageSize, page * pageSize + pageSize);

  return (
    <div className={cn('space-y-3', className)}>
      {searchable && (
        <div className="max-w-xs">
          <Input icon={<Search />} placeholder="Filter rows…" value={query} onChange={(e) => setQuery(e.target.value)} className="h-8 text-xs" />
        </div>
      )}
      <div className="overflow-x-auto rounded-lg border bg-card">
        <table className="w-full text-sm">
          <thead>
            <tr className="border-b bg-muted/40">
              {cols.map((c) => {
                const active = sort?.key === c.key;
                return (
                  <th
                    key={c.key}
                    style={c.width ? { width: c.width } : undefined}
                    onClick={() => setSort(active ? (sort!.dir === 1 ? { key: c.key, dir: -1 } : null) : { key: c.key, dir: 1 })}
                    className={cn(
                      'cursor-pointer select-none whitespace-nowrap px-3 py-2 text-xs font-medium text-muted-foreground hover:text-foreground',
                      c.align === 'right' ? 'text-right' : 'text-left',
                    )}
                  >
                    <span className="inline-flex items-center gap-1">
                      {c.label ?? humanize(c.key)}
                      {active ? sort!.dir === 1 ? <ChevronUp className="size-3" /> : <ChevronDown className="size-3" /> : <ChevronsUpDown className="size-3 opacity-30" />}
                    </span>
                  </th>
                );
              })}
            </tr>
          </thead>
          <tbody>
            {loading
              ? Array.from({ length: 5 }).map((_, i) => (
                  <tr key={i} className="border-b last:border-0">
                    {(cols.length ? cols : [0, 1, 2, 3]).map((_, j) => (
                      <td key={j} className="px-3 py-2.5">
                        <Skeleton className="h-4 w-full max-w-[140px]" />
                      </td>
                    ))}
                  </tr>
                ))
              : visible.map((row, i) => (
                  <tr
                    key={i}
                    onClick={onRowClick ? () => onRowClick(row) : undefined}
                    className={cn('border-b last:border-0 transition-colors hover:bg-muted/40', onRowClick && 'cursor-pointer')}
                  >
                    {cols.map((c) => (
                      <td key={c.key} className={cn('whitespace-nowrap px-3 py-2 tabular', c.align === 'right' && 'text-right')}>
                        {c.render ? (
                          <CellBoundary fallback={(c.format ?? fmt.auto)(row[c.key])}>{renderCell(c, row)}</CellBoundary>
                        ) : (
                          (c.format ?? fmt.auto)(row[c.key])
                        )}
                      </td>
                    ))}
                  </tr>
                ))}
          </tbody>
        </table>
        {!loading && filtered.length === 0 && <EmptyState title={empty} className="py-8" />}
      </div>
      {pages > 1 && (
        <div className="flex items-center justify-between text-xs text-muted-foreground">
          <span className="tabular">
            {page * pageSize + 1}–{Math.min(filtered.length, (page + 1) * pageSize)} of {filtered.length.toLocaleString()}
          </span>
          <div className="flex gap-1">
            <Button size="icon" variant="ghost" disabled={page === 0} onClick={() => setPage(page - 1)}>
              <ChevronLeft className="size-4" />
            </Button>
            <Button size="icon" variant="ghost" disabled={page >= pages - 1} onClick={() => setPage(page + 1)}>
              <ChevronRight className="size-4" />
            </Button>
          </div>
        </div>
      )}
    </div>
  );
}

/**
 * One broken cell renderer shouldn't take down the whole page: show the
 * plain formatted value instead (and still log, so the builder's health
 * check and the console see it).
 */
class CellBoundary extends React.Component<{ fallback: React.ReactNode; children: React.ReactNode }, { failed: boolean }> {
  state = { failed: false };
  static getDerivedStateFromError() {
    return { failed: true };
  }
  componentDidCatch(error: Error) {
    console.error('[app] Table cell render error:', error);
  }
  render() {
    return this.state.failed ? this.props.fallback : this.props.children;
  }
}

function renderCell<Row extends Record<string, unknown>>(c: Column<Row>, row: Row): React.ReactNode {
  const r = c.render!;
  return r.length >= 2 ? (r as (v: unknown, row: Row) => React.ReactNode)(row[c.key], row) : (r as (row: Row) => React.ReactNode)(row);
}

export function humanize(key: string): string {
  return key
    .replace(/_/g, ' ')
    .replace(/([a-z])([A-Z])/g, '$1 $2')
    .toLowerCase()
    .replace(/^\w/, (c) => c.toUpperCase());
}

// ─── AI ─────────────────────────────────────────────────────────────────────

/**
 * "Ask the analyst" panel: a prompt box wired to the workflow's AI agent with
 * a streaming answer. Drop it anywhere; pass `context` to ground the question
 * in what the user is looking at (it's prepended, not shown).
 */
export function AskPanel({
  title = 'Ask the analyst',
  placeholder = 'Ask a question about this data…',
  suggestions = [],
  context,
  className,
}: {
  title?: React.ReactNode;
  placeholder?: string;
  suggestions?: string[];
  context?: string;
  className?: string;
}) {
  const { ask, answer, status, streaming, error } = useAsk();
  const [q, setQ] = useState('');
  const [asked, setAsked] = useState('');

  const submit = (question: string) => {
    const text = question.trim();
    if (!text || streaming) return;
    setAsked(text);
    setQ('');
    void ask(context ? context + '\n\n' + text : text);
  };

  return (
    <Card className={cn('overflow-hidden', className)}>
      <div className="flex items-center gap-2 border-b px-4 py-3">
        <Sparkles className="size-4 text-muted-foreground" />
        <p className="text-sm font-medium">{title}</p>
      </div>
      <div className="space-y-3 p-4">
        {asked && (
          <div className="space-y-2 animate-fade-in">
            <p className="text-xs font-medium text-muted-foreground">{asked}</p>
            {answer ? (
              <Markdown text={answer} />
            ) : streaming ? (
              <div className="space-y-2">
                <Skeleton className="h-3.5 w-4/5" />
                <Skeleton className="h-3.5 w-3/5" />
              </div>
            ) : null}
            {streaming && (
              <p className="flex items-center gap-1.5 text-xs text-muted-foreground">
                <Spinner className="size-3" /> {status || 'Working…'}
              </p>
            )}
            {error && <p className="text-xs text-danger">{error.message}</p>}
            {!streaming && answer && (
              <button onClick={() => openInChat(asked)} className="inline-flex items-center gap-1 text-xs text-muted-foreground underline-offset-4 hover:text-foreground hover:underline">
                <MessageSquare className="size-3" /> Continue in chat
              </button>
            )}
          </div>
        )}
        {!asked && suggestions.length > 0 && (
          <div className="flex flex-wrap gap-1.5">
            {suggestions.map((s) => (
              <button key={s} onClick={() => submit(s)} className="rounded-full border bg-background px-3 py-1 text-xs text-muted-foreground transition-colors hover:bg-accent hover:text-foreground">
                {s}
              </button>
            ))}
          </div>
        )}
        <form
          onSubmit={(e) => {
            e.preventDefault();
            submit(q);
          }}
          className="flex gap-2"
        >
          <div className="min-w-0 flex-1">
            <Input value={q} onChange={(e) => setQ(e.target.value)} placeholder={placeholder} disabled={streaming} />
          </div>
          <Button type="submit" size="icon" className="size-9" loading={streaming} disabled={!q.trim()}>
            {!streaming && <Send className="size-4" />}
          </Button>
        </form>
      </div>
    </Card>
  );
}

/** Minimal markdown: headings, bullets, numbered lists, **bold**, `code`, paragraphs. */
export function Markdown({ text, className }: { text: string; className?: string }) {
  const blocks = text.split(/\n{2,}/);
  return (
    <div className={cn('space-y-2 text-sm leading-relaxed', className)}>
      {blocks.map((block, i) => {
        const lines = block.split('\n').filter(Boolean);
        if (lines.length && lines.every((l) => /^\s*[-*•]\s+/.test(l))) {
          return (
            <ul key={i} className="list-disc space-y-1 pl-5">
              {lines.map((l, j) => (
                <li key={j}>{inline(l.replace(/^\s*[-*•]\s+/, ''))}</li>
              ))}
            </ul>
          );
        }
        if (lines.length && lines.every((l) => /^\s*\d+[.)]\s+/.test(l))) {
          return (
            <ol key={i} className="list-decimal space-y-1 pl-5">
              {lines.map((l, j) => (
                <li key={j}>{inline(l.replace(/^\s*\d+[.)]\s+/, ''))}</li>
              ))}
            </ol>
          );
        }
        const h = /^(#{1,4})\s+(.*)$/.exec(block);
        if (h) return <p key={i} className="pt-1 font-semibold">{inline(h[2])}</p>;
        return (
          <p key={i} className="whitespace-pre-wrap">
            {inline(block)}
          </p>
        );
      })}
    </div>
  );
}

function inline(s: string): React.ReactNode[] {
  return s.split(/(\*\*[^*]+\*\*|`[^`]+`)/g).map((part, i) => {
    if (part.startsWith('**') && part.endsWith('**')) return <strong key={i}>{part.slice(2, -2)}</strong>;
    if (part.startsWith('`') && part.endsWith('`')) return <code key={i} className="rounded bg-muted px-1 py-0.5 font-mono text-[12px]">{part.slice(1, -1)}</code>;
    return part;
  });
}
