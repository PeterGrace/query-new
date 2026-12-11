import type { KpiDelta, ValueFormat } from './types';

// Number formatting for story blocks, shared by the renderers and the plain
// text fallback so both show the same figures.

function toNumber(value: unknown): number | null {
  if (typeof value === 'number') return Number.isFinite(value) ? value : null;
  if (typeof value === 'string' && value.trim() !== '') {
    const n = Number(value);
    return Number.isFinite(n) ? n : null;
  }
  return null;
}

/** Large figures abbreviated ($7.3M), small ones in full with at most 2 decimals. */
function compact(n: number): string {
  const abs = Math.abs(n);
  const sign = n < 0 ? '-' : '';
  // Thousands stay in full up to 9,999: "2,500" reads better than "2.5K".
  const units: Array<[number, number, string]> = [[1e12, 1e12, 'T'], [1e9, 1e9, 'B'], [1e6, 1e6, 'M'], [1e4, 1e3, 'K']];
  const round = (v: number) => Number(v.toFixed(v >= 100 ? 0 : 1));
  for (let i = 0; i < units.length; i++) {
    const [from, size, suffix] = units[i];
    if (abs < from) continue;
    const value = round(abs / size);
    // Rounding can reach the next unit: 999,999 is "1M", not "1000K".
    if (value >= 1000 && i > 0) return `${sign}${round(abs / units[i - 1][1])}${units[i - 1][2]}`;
    return `${sign}${value}${suffix}`;
  }
  return `${sign}${abs.toLocaleString('en-US', { maximumFractionDigits: 2 })}`;
}

/** A value as the reader sees it. Strings that aren't numbers pass through. */
export function formatStoryValue(value: unknown, format: ValueFormat | 'text' = 'number'): string {
  if (value === null || value === undefined || value === '') return '—';
  if (format === 'text') return String(value);
  const n = toNumber(value);
  if (n === null) return String(value);
  switch (format) {
    case 'currency':
      return n < 0 ? `-$${compact(-n)}` : `$${compact(n)}`;
    case 'percent':
      return `${Number(n.toFixed(Math.abs(n) >= 10 ? 1 : 2))}%`;
    default:
      return compact(n);
  }
}

/** "+2.1 pts", "-12.5%", "+$1.2M". */
export function formatDelta(delta: KpiDelta, format: ValueFormat = 'number'): string {
  const sign = delta.value > 0 ? '+' : delta.value < 0 ? '-' : '';
  const abs = Math.abs(delta.value);
  let body: string;
  if (delta.unit === 'percent') body = `${Number(abs.toFixed(1))}%`;
  else if (delta.unit === 'points') body = `${Number(abs.toFixed(1))} pts`;
  else body = formatStoryValue(abs, format);
  return `${sign}${body}`;
}

/** Whether a delta is good, bad or neither news, given which direction is good. */
export function deltaTone(value: number, good: 'up' | 'down' | 'neutral' = 'up'): 'good' | 'bad' | 'neutral' {
  if (value === 0 || good === 'neutral') return 'neutral';
  return (value > 0) === (good === 'up') ? 'good' : 'bad';
}
