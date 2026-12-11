import { describe, expect, it, vi } from 'vitest';
import { csvCell, csvResponse, EXPORT_ROW_CAP, keysetCsvStream } from './admin-log-export';
import type { Page } from './keyset';

async function text(stream: ReadableStream<Uint8Array>): Promise<string> {
  // Keeps the BOM, which Response.text() drops.
  return new TextDecoder('utf-8', { ignoreBOM: true }).decode(await new Response(stream).arrayBuffer());
}

describe('csvCell', () => {
  it('quotes commas, quotes and line breaks', () => {
    expect(csvCell('plain')).toBe('plain');
    expect(csvCell('a,b')).toBe('"a,b"');
    expect(csvCell('say "hi"')).toBe('"say ""hi"""');
    expect(csvCell('SELECT 1\nFROM t')).toBe('"SELECT 1\nFROM t"');
    expect(csvCell('a\rb')).toBe('"a\rb"');
  });

  it('writes null as empty, numbers and booleans as they are, objects as JSON', () => {
    expect(csvCell(null)).toBe('');
    expect(csvCell(undefined)).toBe('');
    expect(csvCell(-3)).toBe('-3');
    expect(csvCell(false)).toBe('false');
    expect(csvCell({ to: 'x', n: 1 })).toBe('"{""to"":""x"",""n"":1}"');
  });

  it.each(['=HYPERLINK("http://evil")', '+1+1', '-2+3', '@SUM(A1)', '\tx', '\rx'])('guards %j against formula injection', (value) => {
    const cell = csvCell(value);
    const unquoted = cell.startsWith('"') ? cell.slice(1, -1).replace(/""/g, '"') : cell;
    expect(unquoted).toBe(`'${value}`);
  });

  it('guards a JSON object only when its text would start a formula (it never does)', () => {
    expect(csvCell({ a: '=1' }).startsWith("'")).toBe(false);
  });
});

describe('keysetCsvStream', () => {
  const columns = ['id', 'note'];
  const toRow = (r: { id: string; note: string }) => [r.id, r.note];

  /** `total` rows served a page at a time, the cursor being the next index. */
  function pager(total: number) {
    const fetchPage = vi.fn(async (limit: number, cursor: string | null): Promise<Page<{ id: string; note: string }>> => {
      const start = cursor ? Number(cursor) : 0;
      const end = Math.min(start + limit, total);
      const items = Array.from({ length: end - start }, (_, i) => ({ id: `r${start + i}`, note: start + i === 0 ? '=cmd' : 'ok' }));
      return { items, nextCursor: end < total ? String(end) : null };
    });
    return fetchPage;
  }

  it('writes the BOM and header, then follows nextCursor to the last page', async () => {
    const fetchPage = pager(5);
    const csv = await text(keysetCsvStream({ columns, toRow, fetchPage, batchSize: 2 }));
    expect(csv).toBe('\uFEFFid,note\r\nr0,\'=cmd\r\nr1,ok\r\nr2,ok\r\nr3,ok\r\nr4,ok');
    expect(fetchPage.mock.calls).toEqual([[2, null], [2, '2'], [2, '4']]);
  });

  it('stops at the cap, asking only for what is left of it', async () => {
    const fetchPage = pager(10);
    const csv = await text(keysetCsvStream({ columns, toRow, fetchPage, batchSize: 4, cap: 6 }));
    expect(csv.split('\r\n')).toHaveLength(1 + 6);
    expect(fetchPage.mock.calls.map((c) => c[0])).toEqual([4, 2]);
  });

  it('is just the header with no rows', async () => {
    expect(await text(keysetCsvStream({ columns, toRow, fetchPage: pager(0) }))).toBe('\uFEFFid,note');
  });

  it('caps at 100k by default', () => {
    expect(EXPORT_ROW_CAP).toBe(100_000);
  });
});

describe('csvResponse', () => {
  it('downloads as a dated CSV attachment, uncached', () => {
    const res = csvResponse(new ReadableStream(), 'audit-log', new Date('2026-11-13T23:00:00Z'));
    expect(res.headers.get('Content-Type')).toBe('text/csv; charset=utf-8');
    expect(res.headers.get('Content-Disposition')).toBe('attachment; filename="audit-log-2026-11-13.csv"');
    expect(res.headers.get('Cache-Control')).toBe('no-store');
  });
});
