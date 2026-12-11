import React, { useEffect, useRef, useState } from 'react';
import { ArrowDownRight, ArrowUpRight } from 'lucide-react';
import { fmt, type Formatter } from './format';
import { cn, Skeleton } from './ui';

/**
 * Data-storytelling primitives. Apps here are made by product managers and
 * marketers to explain what happened in the data they own: a headline, the
 * evidence in chapters, and what to do about it. Every number in a story is
 * computed from query results so the narrative stays true as filters change.
 */

// ─── Reveal ─────────────────────────────────────────────────────────────────

/** Fades content up the first time it scrolls into view. */
export function Reveal({ children, className, delay = 0 }: { children: React.ReactNode; className?: string; delay?: number }) {
  const ref = useRef<HTMLDivElement>(null);
  const [shown, setShown] = useState(false);
  useEffect(() => {
    const el = ref.current;
    if (!el || typeof IntersectionObserver === 'undefined') {
      setShown(true);
      return;
    }
    const io = new IntersectionObserver(
      (entries) => {
        if (entries.some((e) => e.isIntersecting)) {
          setShown(true);
          io.disconnect();
        }
      },
      { rootMargin: '0px 0px -10% 0px' },
    );
    io.observe(el);
    return () => io.disconnect();
  }, []);
  return (
    <div
      ref={ref}
      className={cn('transition-all duration-700 ease-out motion-reduce:transition-none', shown ? 'translate-y-0 opacity-100' : 'translate-y-3 opacity-0', className)}
      style={{ transitionDelay: delay + 'ms' }}
    >
      {children}
    </div>
  );
}

// ─── Story header ───────────────────────────────────────────────────────────

/**
 * The top of a story: the headline is the takeaway as a sentence ("Signups
 * grew 32% after the pricing change"), not a label. `dek` is the one-to-two
 * sentence summary under it.
 */
export function StoryHeader({
  eyebrow,
  headline,
  dek,
  meta,
  actions,
  loading,
  className,
}: {
  eyebrow?: React.ReactNode;
  headline: React.ReactNode;
  dek?: React.ReactNode;
  meta?: React.ReactNode;
  actions?: React.ReactNode;
  loading?: boolean;
  className?: string;
}) {
  return (
    <header className={cn('space-y-3 border-b pb-6', className)}>
      <div className="flex flex-wrap items-center justify-between gap-3">
        {eyebrow && <p className="text-xs font-medium uppercase tracking-wider text-muted-foreground">{eyebrow}</p>}
        {actions && <div className="flex items-center gap-2">{actions}</div>}
      </div>
      {loading ? (
        <div className="space-y-2">
          <Skeleton className="h-8 w-4/5" />
          <Skeleton className="h-8 w-3/5" />
        </div>
      ) : (
        <h1 className="max-w-3xl text-2xl font-semibold leading-tight tracking-tight sm:text-3xl">{headline}</h1>
      )}
      {dek && !loading && <p className="max-w-2xl text-[15px] leading-relaxed text-muted-foreground">{dek}</p>}
      {meta && <p className="text-xs text-muted-foreground">{meta}</p>}
    </header>
  );
}

// ─── Big number ─────────────────────────────────────────────────────────────

/** One hero figure with its comparison and a sentence of context. */
export function BigNumber({
  label,
  value,
  format = fmt.auto,
  delta,
  comparison = 'vs prior period',
  invert,
  context,
  loading,
  className,
}: {
  label: React.ReactNode;
  value: unknown;
  format?: Formatter;
  delta?: number | null;
  comparison?: string;
  invert?: boolean;
  context?: React.ReactNode;
  loading?: boolean;
  className?: string;
}) {
  const good = delta != null && (invert ? delta < 0 : delta > 0);
  const bad = delta != null && (invert ? delta > 0 : delta < 0);
  return (
    <div className={cn('space-y-1', className)}>
      <p className="text-sm text-muted-foreground">{label}</p>
      {loading ? (
        <Skeleton className="h-12 w-40" />
      ) : (
        <p className="text-4xl font-semibold tracking-tight tabular sm:text-5xl">{format(value)}</p>
      )}
      {delta != null && !loading && (
        <p className="flex items-center gap-1.5 text-sm">
          <span className={cn('inline-flex items-center gap-0.5 font-medium', good && 'text-success', bad && 'text-danger', !good && !bad && 'text-muted-foreground')}>
            {delta > 0 ? <ArrowUpRight className="size-4" /> : delta < 0 ? <ArrowDownRight className="size-4" /> : null}
            {fmt.delta(delta)}
          </span>
          <span className="text-muted-foreground">{comparison}</span>
        </p>
      )}
      {context && !loading && <p className="max-w-sm pt-1 text-sm leading-relaxed text-muted-foreground">{context}</p>}
    </div>
  );
}

// ─── Chapter ────────────────────────────────────────────────────────────────

/**
 * A story section. `title` states the chapter's finding as a sentence; the
 * kicker ("01 · Acquisition") orients; children are the evidence (a chart, a
 * table) and a short Narrative.
 */
export function Chapter({
  number,
  kicker,
  title,
  children,
  aside,
  className,
}: {
  number?: number;
  kicker?: React.ReactNode;
  title: React.ReactNode;
  children: React.ReactNode;
  /** Optional right-hand column (a BigNumber, a Callout) beside the narrative. */
  aside?: React.ReactNode;
  className?: string;
}) {
  return (
    <Reveal className={cn('space-y-4', className)}>
      <section className="space-y-4">
        <div className="space-y-1.5">
          {(number !== undefined || kicker) && (
            <p className="text-xs font-medium uppercase tracking-wider text-muted-foreground">
              {number !== undefined && <span className="tabular">{String(number).padStart(2, '0')}</span>}
              {number !== undefined && kicker && <span className="mx-1.5">·</span>}
              {kicker}
            </p>
          )}
          <h2 className="max-w-3xl text-xl font-semibold leading-snug tracking-tight">{title}</h2>
        </div>
        {aside ? (
          <div className="grid gap-6 lg:grid-cols-[1fr_16rem]">
            <div className="min-w-0 space-y-4">{children}</div>
            <div className="space-y-4">{aside}</div>
          </div>
        ) : (
          children
        )}
      </section>
    </Reveal>
  );
}

// ─── Narrative + inline numbers ─────────────────────────────────────────────

/** Story prose: comfortable measure and leading. Put <Num>s in it. */
export function Narrative({ children, className }: { children: React.ReactNode; className?: string }) {
  return <div className={cn('max-w-prose space-y-3 text-[15px] leading-relaxed text-foreground/85', className)}>{children}</div>;
}

/**
 * A live number inside a sentence: formatted, tabular, emphasized; `tone`
 * colors it by direction. Always pass the value from query data — never type
 * a number into a sentence.
 */
export function Num({ value, format = fmt.auto, tone }: { value: unknown; format?: Formatter; tone?: 'up' | 'down' | 'good' | 'bad' }) {
  return (
    <span
      className={cn(
        'font-semibold tabular text-foreground',
        (tone === 'up' || tone === 'good') && 'text-success',
        (tone === 'down' || tone === 'bad') && 'text-danger',
      )}
    >
      {format(value)}
    </span>
  );
}

/** Where the numbers come from and how fresh they are. */
export function Footnote({ children, className }: { children: React.ReactNode; className?: string }) {
  return <p className={cn('border-t pt-4 text-xs leading-relaxed text-muted-foreground', className)}>{children}</p>;
}
