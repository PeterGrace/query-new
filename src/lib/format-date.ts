/**
 * The product's date format: the month spelled out, never a number ("Nov 9"),
 * with the year only when it isn't the current one ("Nov 9, 2025"). Numeric
 * dates read differently across locales (9/11 vs 11/9), so every date shown
 * in the UI goes through here.
 */

type DateInput = string | number | Date;

function dateOptions(date: Date, now: Date): Intl.DateTimeFormatOptions {
  return date.getFullYear() === now.getFullYear()
    ? { month: 'short', day: 'numeric' }
    : { month: 'short', day: 'numeric', year: 'numeric' };
}

/** "Nov 9", or "Nov 9, 2025" outside the current year. */
export function formatDate(value: DateInput, now: Date = new Date()): string {
  const date = new Date(value);
  return date.toLocaleDateString('en-US', dateOptions(date, now));
}

/** "Nov 9, 3:04 PM", or "Nov 9, 2025, 3:04 PM" outside the current year. */
export function formatDateTime(value: DateInput, now: Date = new Date()): string {
  const date = new Date(value);
  return date.toLocaleString('en-US', { ...dateOptions(date, now), hour: 'numeric', minute: '2-digit' });
}
