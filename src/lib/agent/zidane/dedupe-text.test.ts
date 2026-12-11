import { describe, expect, it } from 'vitest';
import { deduplicateAskIntro, deduplicateText } from './dedupe-text';
import { shownSql } from '../tools/scheduled-query';

// The model repeated its intro (in another case), so the line rule fires: it
// keeps the first copy as trimmed, non-blank lines.
const SQL = 'SELECT day,\n    rate\nFROM t\n\nORDER BY day DESC';
const REPEATED = [
  'Signups fell.',
  'Conversion dropped 12 points over three weeks, well below its range.',
  '```sql',
  SQL,
  '```',
  'signups fell.',
  'conversion dropped 12 points over three weeks, well below its range.',
].join('\n');

describe('deduplicateText', () => {
  it('cuts a repeated reply, re-joining trimmed lines', () => {
    expect(deduplicateText(REPEATED)).toBe(
      'Signups fell.\nConversion dropped 12 points over three weeks, well below its range.\n```sql\nSELECT day,\nrate\nFROM t\nORDER BY day DESC\n```',
    );
  });
});

describe('deduplicateAskIntro', () => {
  it('leaves words with a code block as written, so the shown SQL is saved as shown', () => {
    expect(shownSql(deduplicateText(REPEATED))).not.toEqual({ ok: true, sql: SQL });
    expect(deduplicateAskIntro(REPEATED)).toBe(REPEATED);
    expect(shownSql(deduplicateAskIntro(REPEATED))).toEqual({ ok: true, sql: SQL });
  });

  it('still dedupes words without one', () => {
    const plain = REPEATED.replace(/```sql[\s\S]*```\n/, '');
    expect(deduplicateAskIntro(plain)).toBe(deduplicateText(plain));
    expect(deduplicateAskIntro(plain)).not.toBe(plain);
  });
});
