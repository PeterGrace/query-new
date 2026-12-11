import { guardFormula } from '@/lib/csv/escape';

/**
 * The most rows a CSV download of a query returns (POST /api/download/query),
 * whatever LIMIT the SQL carries itself. Client-safe: the SQL editor names it.
 */
export const DOWNLOAD_ROW_LIMIT = 100_000;

/** What a download marked `X-Truncated: true` tells the user. */
export const TRUNCATED_DOWNLOAD_NOTICE = `Downloaded the first ${DOWNLOAD_ROW_LIMIT.toLocaleString('en-US')} rows: the query returned more`;

// Rows encoded per chunk of the response body.
const ROWS_PER_CHUNK = 1_000;

// Excel reads a CSV without a byte-order mark as the system code page.
const BOM = '\uFEFF';

function escapeCSVField(value: unknown): string {
  if (value === null || value === undefined) return '';
  // A JSON, array or struct column, as the adapters return it (toJsonSafe): String() would write "[object Object]".
  const json = Array.isArray(value) || (typeof value === 'object' && Object.getPrototypeOf(value) === Object.prototype);
  const str = guardFormula(value, json ? JSON.stringify(value) : String(value));
  if (str.includes(',') || str.includes('"') || str.includes('\n') || str.includes('\r')) {
    return `"${str.replace(/"/g, '""')}"`;
  }
  return str;
}

/**
 * `rows` as a CSV body (BOM, header line, CRLF between lines), encoded a chunk
 * of rows at a time as the response is read, so the whole file is never held
 * as one string.
 */
export function csvStream(columns: string[], rows: Record<string, unknown>[]): ReadableStream<Uint8Array> {
  const encoder = new TextEncoder();
  let next = 0;
  return new ReadableStream({
    start(controller) {
      controller.enqueue(encoder.encode(BOM + columns.map(escapeCSVField).join(',')));
    },
    pull(controller) {
      if (next >= rows.length) {
        controller.close();
        return;
      }
      const end = Math.min(next + ROWS_PER_CHUNK, rows.length);
      let chunk = '';
      for (; next < end; next++) {
        chunk += '\r\n' + columns.map((col) => escapeCSVField(rows[next][col])).join(',');
      }
      controller.enqueue(encoder.encode(chunk));
    },
  });
}
