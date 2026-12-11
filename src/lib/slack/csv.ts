import { stringify } from 'csv-stringify/sync';
import { guardFormula } from '@/lib/csv/escape';

const MAX_CSV_ROWS = 10_000;

function cellText(value: unknown): string {
  if (value === null || value === undefined) return '';
  if (value instanceof Date) return value.toISOString();
  if (Buffer.isBuffer(value)) return value.toString('base64');
  if (typeof value === 'object') return JSON.stringify(value);
  return String(value);
}

function sanitizeCell(value: unknown): string {
  return guardFormula(value, cellText(value));
}

export function generateCsv(
  columns: string[],
  rows: Record<string, unknown>[],
): { buffer: Buffer; truncated: boolean; totalRows: number } {
  const totalRows = rows.length;
  const truncated = totalRows > MAX_CSV_ROWS;
  const capped = truncated ? rows.slice(0, MAX_CSV_ROWS) : rows;

  const effectiveColumns = columns.length > 0 ? columns : Object.keys(capped[0] ?? {});
  if (effectiveColumns.length === 0) {
    return { buffer: Buffer.alloc(0), truncated: false, totalRows };
  }

  const records = capped.map((row) =>
    effectiveColumns.map((col) => sanitizeCell(row[col])),
  );

  const csvString = stringify([effectiveColumns.map(sanitizeCell), ...records]);
  return {
    buffer: Buffer.from('\uFEFF' + csvString, 'utf-8'),
    truncated,
    totalRows,
  };
}

export function sanitizeFilename(name: string, timezone: string): string {
  const dateStr = new Intl.DateTimeFormat('en-CA', {
    year: 'numeric', month: '2-digit', day: '2-digit', timeZone: timezone,
  }).format(new Date());

  const clean = name.replace(/[^a-z0-9-]/gi, '_').substring(0, 100);
  return `${clean || 'query'}_${dateStr}.csv`;
}
