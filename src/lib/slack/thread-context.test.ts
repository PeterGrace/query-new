import { describe, expect, it } from 'vitest';
import { MAX_MSG_CHARS } from '@/lib/agent/zidane/prompt';
import { buildThreadContextMessage, runThresholdRule, SEED_BLOCK_MAX_CHARS, SEED_LINE_MAX_CHARS } from './thread-context';

const ITEM = {
  name: 'Enterprise changes',
  sqlQuery: 'SELECT deal FROM changes_now',
  thresholdMetric: 'row_count',
  thresholdColumn: null,
  thresholdOperator: 'gte',
  thresholdValue: '100.000000',
};

const NO_CHECK = {
  checkSql: null,
  checkResultSnapshot: null,
  checkResultColumns: null,
  checkResultRowCount: null,
  thresholdMetric: null,
  thresholdColumn: null,
  thresholdOperator: null,
  thresholdValue: null,
};

const PLAIN_RUN = {
  ...NO_CHECK,
  resultSnapshot: [{ deal: 'Acme' }],
  resultColumns: ['deal'],
  resultRowCount: 1,
  reportSql: null,
  thresholdActualValue: null,
};

const REPORT_RUN = {
  resultSnapshot: [{ deal: 'Acme', arr: 1200 }],
  resultColumns: ['deal', 'arr'],
  resultRowCount: 1,
  reportSql: 'SELECT deal, arr FROM waterfall',
  thresholdActualValue: '3.000000',
  checkSql: 'SELECT deal FROM changes',
  checkResultSnapshot: [{ deal: 'Acme' }, { deal: 'Globex' }, { deal: 'Initech' }],
  checkResultColumns: ['deal'],
  checkResultRowCount: 3,
  thresholdMetric: 'row_count',
  thresholdColumn: null,
  thresholdOperator: 'gt',
  thresholdValue: '0.000000',
};

/** A report run from before migration 0059: check rows, but no stored check SQL or rule. */
const PRE_STORE_RUN = { ...REPORT_RUN, checkSql: null, thresholdMetric: null, thresholdColumn: null, thresholdOperator: null, thresholdValue: null };

/** The check-rows block of a seed: its label line and the JSON after it. */
function checkRowsBlock(seed: string): string {
  return seed.slice(seed.indexOf('Check rows ('), seed.indexOf('\n\nReport SQL:'));
}

/** Rows whose pretty JSON, as the seed prints it, is exactly `length` chars. */
function rowsOfJsonLength(length: number): Record<string, unknown>[] {
  const pad = length - JSON.stringify([{ deal: 'a' }, { deal: '' }], null, 2).length;
  return [{ deal: 'a' }, { deal: 'x'.repeat(pad) }];
}

describe('buildThreadContextMessage', () => {
  it('keeps the message for a run without a report query unchanged', () => {
    expect(buildThreadContextMessage(ITEM, PLAIN_RUN)).toBe(`[Context from Slack thread]

Scheduled query: "Enterprise changes"

SQL:
\`\`\`sql
SELECT deal FROM changes_now
\`\`\`

Result: 1 rows
Columns: deal

Sample data:
[
  {
    "deal": "Acme"
  }
]`);
  });

  it('gives a report run the check SQL, rule and rows ahead of the report', () => {
    expect(buildThreadContextMessage(ITEM, REPORT_RUN)).toBe(`[Context from Slack thread]

Scheduled query: "Enterprise changes"

This report was posted because the check query tripped its threshold: row_count = 3 > 0.

Check SQL:
\`\`\`sql
SELECT deal FROM changes
\`\`\`

Check result: 3 rows
Check columns: deal

Check rows (all):
[
  {
    "deal": "Acme"
  },
  {
    "deal": "Globex"
  },
  {
    "deal": "Initech"
  }
]

Report SQL:
\`\`\`sql
SELECT deal, arr FROM waterfall
\`\`\`

Result: 1 rows
Columns: deal, arr

Sample data:
[
  {
    "deal": "Acme",
    "arr": 1200
  }
]`);
  });

  it('describes the check the run executed, not the item as edited since', () => {
    const out = buildThreadContextMessage(ITEM, REPORT_RUN);

    expect(out).toContain('row_count = 3 > 0.');
    expect(out).not.toContain('changes_now');
    expect(out).not.toContain('>= 100');
  });

  it("labels the item's current rule as such for a run stored before the rule was", () => {
    const out = buildThreadContextMessage(ITEM, PRE_STORE_RUN);

    expect(out).toContain(
      "This report was posted because the check query tripped its threshold; its actual value was 3. This run predates storing the rule it ran with; the item's current rule, which may have been edited since, is row_count >= 100.",
    );
    expect(out).not.toContain('row_count = 3 >= 100');
  });

  it("falls back to the item's current check SQL for a run stored before the check was", () => {
    const out = buildThreadContextMessage(ITEM, PRE_STORE_RUN);

    expect(out).toContain(
      "Check SQL (the item's current query: this run predates storing the one it ran):\n```sql\nSELECT deal FROM changes_now\n```",
    );
  });

  it('names the column of a column metric', () => {
    const out = buildThreadContextMessage(ITEM, { ...REPORT_RUN, thresholdMetric: 'sum', thresholdColumn: 'ARR', thresholdActualValue: '1500.5' });

    expect(out).toContain('sum(ARR) = 1500.5 > 0.');
  });

  it('shows at most 50 check rows and says how many there were', () => {
    const rows = Array.from({ length: 60 }, (_, i) => ({ deal: `d${i}` }));
    const out = buildThreadContextMessage(ITEM, { ...REPORT_RUN, checkResultSnapshot: rows, checkResultRowCount: 900 });

    expect(out).toContain('Check result: 900 rows');
    expect(out).toContain('Check rows (first 50 of 900):');
    expect(out).toContain('"d49"');
    expect(out).not.toContain('"d50"');
  });

  it('drops trailing check rows that would push the rows past the block budget', () => {
    const rows = Array.from({ length: 10 }, (_, i) => ({ deal: `d${i}`, note: 'x'.repeat(4_000) }));
    const out = buildThreadContextMessage(ITEM, { ...REPORT_RUN, checkResultSnapshot: rows, checkResultRowCount: 10 });

    expect(out).toContain('Check rows (first 2 of 10):');
    expect(out).toContain('"d1"');
    expect(out).not.toContain('"d2"');
    expect(checkRowsBlock(out).length).toBeLessThanOrEqual('Check rows (first 2 of 10):\n'.length + SEED_BLOCK_MAX_CHARS);
  });

  it('keeps every check row when their JSON is exactly the budget', () => {
    const rows = rowsOfJsonLength(SEED_BLOCK_MAX_CHARS);
    const out = buildThreadContextMessage(ITEM, { ...REPORT_RUN, checkResultSnapshot: rows, checkResultRowCount: 2 });

    expect(checkRowsBlock(out)).toBe(`Check rows (all):\n${JSON.stringify(rows, null, 2)}`);
  });

  it('drops the last check row when the JSON is one char over the budget', () => {
    const rows = rowsOfJsonLength(SEED_BLOCK_MAX_CHARS + 1);
    const out = buildThreadContextMessage(ITEM, { ...REPORT_RUN, checkResultSnapshot: rows, checkResultRowCount: 2 });

    expect(checkRowsBlock(out)).toBe(`Check rows (first 1 of 2):\n${JSON.stringify(rows.slice(0, 1), null, 2)}`);
  });

  it('shows no check rows when the first one alone exceeds the budget', () => {
    const rows = [{ deal: 'x'.repeat(SEED_BLOCK_MAX_CHARS) }];
    const out = buildThreadContextMessage(ITEM, { ...REPORT_RUN, checkResultSnapshot: rows, checkResultRowCount: 1 });

    expect(out).toContain('Check rows (first 0 of 1):\n[]');
    expect(out).not.toContain('x'.repeat(100));
  });
});

describe('buildThreadContextMessage size caps', () => {
  const wideRows = (prefix: string) => Array.from({ length: 10 }, (_, i) => ({ deal: `${prefix}${i}`, note: 'x'.repeat(4_000) }));
  const longSql = (table: string) => `SELECT * FROM ${table} WHERE ${'1 = 1 AND '.repeat(SEED_BLOCK_MAX_CHARS / 5)}TRUE`;
  const truncated = (text: string) => `[truncated: first ${SEED_LINE_MAX_CHARS} of ${text.length} characters]`;
  // 7-char names: 111 of them with ", " between make 997 chars, 112 would make 1006.
  const COLUMNS_300 = Array.from({ length: 300 }, (_, i) => `col_${String(i).padStart(3, '0')}`);

  it('drops trailing sample rows past the block budget and says how many are shown', () => {
    const out = buildThreadContextMessage(ITEM, { ...PLAIN_RUN, resultSnapshot: wideRows('s'), resultRowCount: 900 });

    expect(out).toContain('Sample data (first 2 of 900):');
    expect(out).toContain('"s1"');
    expect(out).not.toContain('"s2"');
  });

  it('keeps the plain sample label when only the row count limits the sample', () => {
    const rows = Array.from({ length: 60 }, (_, i) => ({ deal: `d${i}` }));
    const out = buildThreadContextMessage(ITEM, { ...PLAIN_RUN, resultSnapshot: rows, resultRowCount: 900 });

    expect(out).toContain('Sample data:\n[');
    expect(out).toContain('"d49"');
    expect(out).not.toContain('"d50"');
  });

  it('cuts an over-long item SQL and says how long it was', () => {
    const sql = longSql('changes_now');
    const out = buildThreadContextMessage({ ...ITEM, sqlQuery: sql }, PLAIN_RUN);

    expect(out).toContain(
      `SQL:\n\`\`\`sql\n${sql.slice(0, SEED_BLOCK_MAX_CHARS)}\n-- [truncated: first ${SEED_BLOCK_MAX_CHARS} of ${sql.length} characters]\n\`\`\``,
    );
  });

  it('cuts an over-long check SQL the same way', () => {
    const checkSql = longSql('changes');
    const out = buildThreadContextMessage(ITEM, { ...REPORT_RUN, checkSql });

    expect(out).toContain(`Check SQL:\n\`\`\`sql\n${checkSql.slice(0, SEED_BLOCK_MAX_CHARS)}\n-- [truncated: first ${SEED_BLOCK_MAX_CHARS} of ${checkSql.length} characters]`);
  });

  it('cuts an over-long report SQL the same way', () => {
    const reportSql = longSql('waterfall');
    const out = buildThreadContextMessage(ITEM, { ...REPORT_RUN, reportSql });

    expect(out).toContain(`Report SQL:\n\`\`\`sql\n${reportSql.slice(0, SEED_BLOCK_MAX_CHARS)}\n-- [truncated: first ${SEED_BLOCK_MAX_CHARS} of ${reportSql.length} characters]`);
  });

  it('keeps SQL of exactly the block budget whole', () => {
    const sql = 'S'.repeat(SEED_BLOCK_MAX_CHARS);
    const out = buildThreadContextMessage({ ...ITEM, sqlQuery: sql }, PLAIN_RUN);

    expect(out).toContain(`${sql}\n\`\`\``);
    expect(out).not.toContain('[truncated');
  });

  it('cuts an over-long item name and says how long it was', () => {
    const name = 'n'.repeat(SEED_LINE_MAX_CHARS + 5);
    const out = buildThreadContextMessage({ ...ITEM, name }, PLAIN_RUN);

    expect(out).toContain(`Scheduled query: "${'n'.repeat(SEED_LINE_MAX_CHARS)}" ${truncated(name)}\n`);
  });

  it('cuts an over-long rule column in the trigger line and says how long it was', () => {
    const column = 'c'.repeat(SEED_LINE_MAX_CHARS + 5);
    const out = buildThreadContextMessage(ITEM, { ...REPORT_RUN, thresholdMetric: 'sum', thresholdColumn: column, thresholdActualValue: '7' });

    expect(out).toContain(`threshold: sum(${'c'.repeat(SEED_LINE_MAX_CHARS)} ${truncated(column)}) = 7 > 0.`);
  });

  it('cuts an over-long rule metric in the trigger line and says how long it was', () => {
    const metric = 'm'.repeat(SEED_LINE_MAX_CHARS + 5);
    const out = buildThreadContextMessage(ITEM, { ...REPORT_RUN, thresholdMetric: metric });

    expect(out).toContain(`threshold: ${'m'.repeat(SEED_LINE_MAX_CHARS)} ${truncated(metric)} = 3 > 0.`);
  });

  it('cuts an over-long unknown rule operator in the trigger line and says how long it was', () => {
    const operator = 'o'.repeat(SEED_LINE_MAX_CHARS + 5);
    const out = buildThreadContextMessage(ITEM, { ...REPORT_RUN, thresholdOperator: operator });

    expect(out).toContain(`threshold: row_count = 3 ${'o'.repeat(SEED_LINE_MAX_CHARS)} ${truncated(operator)} 0.`);
  });

  it('lists only the leading columns that fit and says how many there were', () => {
    const out = buildThreadContextMessage(ITEM, { ...PLAIN_RUN, resultColumns: COLUMNS_300 });
    const line = out.split('\n').find((l) => l.startsWith('Columns: '));

    expect(line).toBe(`Columns: ${COLUMNS_300.slice(0, 111).join(', ')} [first 111 of 300 columns]`);
  });

  it('cuts over-long check columns the same way', () => {
    const out = buildThreadContextMessage(ITEM, { ...REPORT_RUN, checkResultColumns: COLUMNS_300 });

    expect(out).toContain(`Check columns: ${COLUMNS_300.slice(0, 111).join(', ')} [first 111 of 300 columns]\n`);
  });

  it('keeps a column list of exactly the line budget whole', () => {
    const columns = ['c'.repeat(SEED_LINE_MAX_CHARS)];
    const out = buildThreadContextMessage(ITEM, { ...PLAIN_RUN, resultColumns: columns });

    expect(out).toContain(`Columns: ${columns[0]}\n`);
    expect(out).not.toContain('columns]');
  });

  it('fits a report seed with every block and line over budget into one history message', () => {
    const wideColumns = Array.from({ length: 2_000 }, (_, i) => `column_${i}`);
    const out = buildThreadContextMessage({ ...ITEM, name: 'n'.repeat(5_000) }, {
      ...REPORT_RUN,
      thresholdMetric: 'm'.repeat(10_000),
      thresholdColumn: 'c'.repeat(10_000),
      thresholdOperator: 'o'.repeat(10_000),
      resultColumns: wideColumns,
      checkResultColumns: wideColumns,
      checkSql: longSql('changes'),
      reportSql: longSql('waterfall'),
      checkResultSnapshot: wideRows('c'),
      checkResultRowCount: 10,
      resultSnapshot: wideRows('r'),
      resultRowCount: 10,
    });

    expect(out.length).toBeLessThanOrEqual(MAX_MSG_CHARS);
    expect(out).toContain('Sample data (first 2 of 10):');
  });
});

describe('runThresholdRule', () => {
  it("returns the run's stored rule", () => {
    expect(runThresholdRule(ITEM, REPORT_RUN)).toEqual({ metric: 'row_count', column: null, operator: 'gt', value: '0.000000' });
  });

  it("returns the item's rule when the run stored none", () => {
    expect(runThresholdRule(ITEM, NO_CHECK)).toEqual({ metric: 'row_count', column: null, operator: 'gte', value: '100.000000' });
  });
});
