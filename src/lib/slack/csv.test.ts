import { describe, expect, it } from 'vitest';
import { generateCsv } from './csv';

const text = (columns: string[], rows: Record<string, unknown>[]) =>
  generateCsv(columns, rows).buffer.toString('utf-8').replace(/^\uFEFF/, '');

describe('generateCsv', () => {
  it.each(['=1+1', '+1', '-1+2', '@SUM(A1)'])('prefixes a text cell %j that would start a formula', (value) => {
    expect(text(['V'], [{ V: value }])).toBe(`V\n'${value}\n`);
  });

  it.each(['\tx', '\rx'])('prefixes %j, quoting it where csv-stringify does', (value) => {
    expect(text(['V'], [{ V: value }])).toMatch(new RegExp(`^V\\n"?'${value}"?\\n$`));
  });

  it('leaves negative numbers and plain numeric strings (an exact NUMBER) as numbers, but guards a formula', () => {
    expect(text(['N', 'S'], [{ N: -42, S: '-42' }, { N: -1.5, S: '7' }, { N: 0, S: '-2+3' }])).toBe("N,S\n-42,-42\n-1.5,7\n0,'-2+3\n");
  });

  it('keeps quoting and quote-doubling on a guarded cell', () => {
    expect(text(['V'], [{ V: '=HYPERLINK("http://x","y")' }])).toBe('V\n"\'=HYPERLINK(""http://x"",""y"")"\n');
  });

  it('guards header cells', () => {
    expect(text(['=X'], [{ '=X': 1 }])).toBe("'=X\n1\n");
  });
});
