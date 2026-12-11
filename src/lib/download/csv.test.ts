import { describe, expect, it } from 'vitest';
import { csvStream } from './csv';

// Response.text() would drop the byte-order mark these tests look for.
const read = async (stream: ReadableStream<Uint8Array>) =>
  new TextDecoder('utf-8', { ignoreBOM: true }).decode(await new Response(stream).arrayBuffer());

describe('csvStream', () => {
  it('starts with a byte-order mark and the header, and separates lines with CRLF', async () => {
    const csv = await read(csvStream(['A', 'B'], [{ A: 1, B: 'x' }, { A: 2, B: 'y' }]));
    expect(csv).toBe('\uFEFFA,B\r\n1,x\r\n2,y');
  });

  it('quotes fields holding a comma, quote or line break, doubling quotes', async () => {
    const csv = await read(csvStream(['V'], [{ V: 'a,b' }, { V: 'say "hi"' }, { V: 'two\nlines' }, { V: 'cr\r' }]));
    expect(csv).toBe('\uFEFFV\r\n"a,b"\r\n"say ""hi"""\r\n"two\nlines"\r\n"cr\r"');
  });

  it.each(['=1+1', '+1', '-1+2', '@SUM(A1)', '\tx'])('prefixes a text cell %j that would start a formula', async (value) => {
    expect(await read(csvStream(['V'], [{ V: value }]))).toBe(`\uFEFFV\r\n'${value}`);
  });

  it('quotes a guarded cell that starts with CR, quote prefix inside the quotes', async () => {
    expect(await read(csvStream(['V'], [{ V: '\r=1' }]))).toBe('\uFEFFV\r\n"\'\r=1"');
  });

  it('keeps quoting and quote-doubling on a guarded cell', async () => {
    const csv = await read(csvStream(['V'], [{ V: '=HYPERLINK("http://x","y")' }]));
    expect(csv).toBe('\uFEFFV\r\n"\'=HYPERLINK(""http://x"",""y"")"');
  });

  it('leaves negative numbers and plain numeric strings (an exact NUMBER) as numbers, but guards a formula', async () => {
    const csv = await read(csvStream(['N', 'S'], [{ N: -42, S: '-42' }, { N: -1.5, S: '7' }, { N: 0, S: '-2+3' }]));
    expect(csv).toBe("\uFEFFN,S\r\n-42,-42\r\n-1.5,7\r\n0,'-2+3");
  });

  it('guards header cells', async () => {
    expect(await read(csvStream(['=X'], []))).toBe("\uFEFF'=X");
  });

  it('writes a JSON, array or struct cell as JSON', async () => {
    const csv = await read(csvStream(['id', 'payload', 'tags'], [{ id: 1, payload: { plan: 'pro', seats: 3 }, tags: ['a', 'b'] }]));
    expect(csv).toBe('\uFEFFid,payload,tags\r\n1,"{""plan"":""pro"",""seats"":3}","[""a"",""b""]"');
  });

  it('writes null and missing values as empty fields', async () => {
    expect(await read(csvStream(['A', 'B'], [{ A: null }]))).toBe('\uFEFFA,B\r\n,');
  });

  it('writes only the header for an empty result', async () => {
    expect(await read(csvStream(['A'], []))).toBe('\uFEFFA');
  });

  it('writes every row, in order, of a result spanning many chunks', async () => {
    const rows = Array.from({ length: 2_501 }, (_, i) => ({ N: i }));
    const lines = (await read(csvStream(['N'], rows))).split('\r\n');
    expect(lines).toHaveLength(2_502);
    expect(lines.slice(1)).toEqual(rows.map((r) => String(r.N)));
  });
});
