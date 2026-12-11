// Number and label formatting shared by the chart renderers.

/** Compact form for axis ticks, e.g. 1.2M, 500K. */
export function formatCompactNumber(value: number): string {
  if (value === 0) return '0';

  const absValue = Math.abs(value);
  const sign = value < 0 ? '-' : '';

  if (absValue >= 1_000_000_000) {
    return `${sign}${(absValue / 1_000_000_000).toFixed(1).replace(/\.0$/, '')}B`;
  }
  if (absValue >= 1_000_000) {
    return `${sign}${(absValue / 1_000_000).toFixed(1).replace(/\.0$/, '')}M`;
  }
  if (absValue >= 1_000) {
    return `${sign}${(absValue / 1_000).toFixed(1).replace(/\.0$/, '')}K`;
  }
  // Number() drops trailing zeros: 1.5, not 1.50.
  return `${sign}${Number(absValue.toFixed(2))}`;
}

const ISO_DATE = /^(\d{4})-(\d{2})-(\d{2})(?:[T ][\d:.]+Z?)?$/;

/**
 * Shortens ISO date ticks ("2026-03-05" -> "Mar 5"). Warehouse queries return
 * dates as full ISO strings, which take ~80px each and force the axis to drop
 * most of its ticks. Anything that is not an ISO date passes through untouched.
 * Parsed as UTC so a day bucket never renders as the previous day west of GMT.
 */
export function formatAxisLabel(value: unknown): string {
  if (typeof value !== 'string') return String(value ?? '');
  const match = ISO_DATE.exec(value);
  if (!match) return value;
  const [, y, m, d] = match;
  const date = new Date(Date.UTC(Number(y), Number(m) - 1, Number(d)));
  return date.toLocaleDateString('en-US', { month: 'short', day: 'numeric', timeZone: 'UTC' });
}
