/** Number/date formatters used across the kit. All are null-safe and return '—' for missing values. */

const DASH = '—';

function toNumber(v: unknown): number | null {
  if (v === null || v === undefined || v === '') return null;
  const n = typeof v === 'number' ? v : Number(v);
  return Number.isFinite(n) ? n : null;
}

// A TIMESTAMP_NTZ in the session's text, `2024-01-01 00:00:00.000`, has no zone.
const ZONELESS_DATETIME = /^\d{4}-\d{2}-\d{2}[ T]\d{2}:\d{2}(:\d{2}(\.\d+)?)?$/;

/**
 * A date value as the formatters read it. Zone-less date-times are read as UTC,
 * as date-only text is: the browser would read them in the viewer's zone, and
 * the formatters show UTC, so east of UTC midnight became the day before.
 */
export function parseDate(v: unknown): Date {
  if (v instanceof Date) return v;
  const s = String(v);
  return new Date(ZONELESS_DATETIME.test(s) ? s.replace(' ', 'T') + 'Z' : s);
}

export const fmt = {
  number(v: unknown, digits = 0): string {
    const n = toNumber(v);
    return n === null ? DASH : n.toLocaleString(undefined, { maximumFractionDigits: digits, minimumFractionDigits: digits });
  },
  compact(v: unknown): string {
    const n = toNumber(v);
    return n === null ? DASH : new Intl.NumberFormat(undefined, { notation: 'compact', maximumFractionDigits: 1 }).format(n);
  },
  currency(v: unknown, opts: { compact?: boolean; currency?: string } = {}): string {
    const n = toNumber(v);
    if (n === null) return DASH;
    return new Intl.NumberFormat(undefined, {
      style: 'currency',
      currency: opts.currency ?? 'USD',
      notation: opts.compact ? 'compact' : 'standard',
      maximumFractionDigits: opts.compact ? 1 : Math.abs(n) >= 1000 ? 0 : 2,
    }).format(n);
  },
  /** 0.123 → "12.3%". Pass `{ ratio: false }` when the value is already a percent. */
  percent(v: unknown, opts: { digits?: number; ratio?: boolean } = {}): string {
    const n = toNumber(v);
    if (n === null) return DASH;
    const pct = opts.ratio === false ? n : n * 100;
    return pct.toFixed(opts.digits ?? 1) + '%';
  },
  /** Signed percent change, "+4.2%" / "−3.1%". Input is a ratio (0.042). */
  delta(v: unknown, digits = 1): string {
    const n = toNumber(v);
    if (n === null) return DASH;
    const sign = n > 0 ? '+' : n < 0 ? '−' : '';
    return sign + Math.abs(n * 100).toFixed(digits) + '%';
  },
  date(v: unknown, style: 'short' | 'medium' | 'month' | 'day' = 'medium'): string {
    if (v === null || v === undefined || v === '') return DASH;
    const d = parseDate(v);
    if (Number.isNaN(d.getTime())) return String(v);
    const opts: Intl.DateTimeFormatOptions =
      style === 'month'
        ? { month: 'short', year: '2-digit', timeZone: 'UTC' }
        : style === 'day'
          ? { month: 'short', day: 'numeric', timeZone: 'UTC' }
          : style === 'short'
            ? { month: 'numeric', day: 'numeric', year: '2-digit', timeZone: 'UTC' }
            : { month: 'short', day: 'numeric', year: 'numeric', timeZone: 'UTC' };
    return d.toLocaleDateString(undefined, opts);
  },
  /** Best-effort formatter for an unknown cell value. */
  auto(v: unknown): string {
    if (v === null || v === undefined) return DASH;
    if (typeof v === 'number') return Number.isInteger(v) ? fmt.number(v) : fmt.number(v, 2);
    if (typeof v === 'boolean') return v ? 'Yes' : 'No';
    if (typeof v === 'string' && /^\d{4}-\d{2}-\d{2}(T| |$)/.test(v)) return fmt.date(v);
    return String(v);
  },
};

export type Formatter = (v: unknown) => string;
