import { describe, expect, it } from 'vitest';
import { collectEvidenceCalls, EVIDENCE_LIMITS, formatEvidence, type EvidenceCall, type StoredRunEvent } from './review-evidence';

const use = (callId: string, toolName: string, toolInput: unknown): StoredRunEvent => ({
  type: 'tool_use',
  data: { type: 'tool_use', toolName, toolInput, callId },
});
const result = (callId: string, toolName: string, toolResult: unknown, toolIsError = false): StoredRunEvent => ({
  type: 'tool_result',
  data: { type: 'tool_result', toolName, toolResult, toolIsError, callId },
});

const table = (rows: Record<string, unknown>[]) => ({ columns: Object.keys(rows[0] ?? {}), rows, row_count: rows.length });

describe('collectEvidenceCalls', () => {
  it('pairs parallel calls to the same tool by callId, not arrival order', () => {
    const calls = collectEvidenceCalls([
      use('a', 'query_snowflake', { sql: 'SELECT 1 AS A' }),
      use('b', 'query_snowflake', { sql: 'SELECT 2 AS B' }),
      result('b', 'query_snowflake', table([{ B: 2 }])),
      result('a', 'query_snowflake', table([{ A: 1 }])),
    ]);

    expect(calls).toEqual([
      { toolName: 'query_snowflake', input: { sql: 'SELECT 1 AS A' }, result: table([{ A: 1 }]), isError: false },
      { toolName: 'query_snowflake', input: { sql: 'SELECT 2 AS B' }, result: table([{ B: 2 }]), isError: false },
    ]);
  });

  it('leaves out agent-authored and documentation calls', () => {
    const calls = collectEvidenceCalls([
      use('c1', 'generate_chart', { data: [{ x: 1 }] }),
      result('c1', 'generate_chart', 'chart'),
      use('c2', 'spawn', { task: 't' }),
      result('c2', 'spawn', 'The total is 42.'),
      use('c3', 'get_metrics_docs', {}),
      result('c3', 'get_metrics_docs', 'ARR is ...'),
      use('c4', 'execute_python', { code: 'print(6*7)' }),
      result('c4', 'execute_python', '42'),
    ]);

    expect(calls.map((c) => c.toolName)).toEqual(['execute_python']);
  });

  it('pairs a reused callId with the earliest call still waiting for a result', () => {
    const calls = collectEvidenceCalls([
      use('x', 'query_snowflake', { sql: 'SELECT 1' }),
      result('x', 'query_snowflake', 'first'),
      use('x', 'query_snowflake', { sql: 'SELECT 2' }),
      result('x', 'query_snowflake', 'second'),
    ]);

    expect(calls.map((c) => [c.input, c.result])).toEqual([
      [{ sql: 'SELECT 1' }, 'first'],
      [{ sql: 'SELECT 2' }, 'second'],
    ]);
  });

  it('leaves out a call that has no result yet', () => {
    const calls = collectEvidenceCalls([use('r', 'query_snowflake', { sql: 'SELECT 1' })]);
    expect(calls).toEqual([]);
  });
});

describe('formatEvidence', () => {
  it('shows the SQL and the result values of a query', () => {
    const { text, total, omitted } = formatEvidence([
      { toolName: 'query_snowflake', input: { sql: ' SELECT COUNT(*) AS SIGNUPS FROM t ' }, result: table([{ SIGNUPS: 1284 }]), isError: false },
    ]);

    expect(text).toContain('### Call 1: query_snowflake');
    expect(text).toContain('SQL:\nSELECT COUNT(*) AS SIGNUPS FROM t');
    expect(text).toContain('{"columns":["SIGNUPS"],"rows":[[1284]]}');
    expect({ total, omitted }).toEqual({ total: 1, omitted: 0 });
  });

  it('caps the rows shown per result and says how many there were', () => {
    const rows = Array.from({ length: EVIDENCE_LIMITS.maxRows + 10 }, (_, i) => ({ N: i }));
    const { text } = formatEvidence([{ toolName: 'query_snowflake', input: { sql: 'SELECT N' }, result: table(rows), isError: false }]);

    expect(text).toContain(`Result: ${rows.length} rows, first ${EVIDENCE_LIMITS.maxRows} shown`);
    expect(text).toContain(`[${EVIDENCE_LIMITS.maxRows - 1}]]}`);
    expect(text).not.toContain(`[${EVIDENCE_LIMITS.maxRows}]`);
  });

  it('shows fewer rows of a wide table so its rows stay within the table limit', () => {
    const wideRow = Object.fromEntries(Array.from({ length: 200 }, (_, c) => [`COLUMN_${c}`, 1_000_000 + c]));
    const rows = Array.from({ length: 1000 }, () => ({ ...wideRow }));

    const { text } = formatEvidence([{ toolName: 'query_snowflake', input: { sql: 'SELECT *' }, result: table(rows), isError: false }]);

    const [, head, json] = text.split('\n').filter((l) => l !== 'SQL:' && l !== 'SELECT *');
    const shown = Number(/first (\d+) shown/.exec(head)?.[1]);
    expect(shown).toBeGreaterThan(0);
    expect(shown).toBeLessThan(EVIDENCE_LIMITS.maxRows);
    expect(json.length).toBeLessThanOrEqual(EVIDENCE_LIMITS.maxTableChars);
    expect(JSON.parse(json).rows).toHaveLength(shown);
  });

  it('cuts a single row too large for the table limit', () => {
    const rows = [{ NOTE: 'y'.repeat(100_000) }];

    const { text } = formatEvidence([{ toolName: 'query_snowflake', input: { sql: 'SELECT NOTE' }, result: table(rows), isError: false }]);

    expect(text).toContain('Result: 1 row\n');
    expect(text).toMatch(/… \[cut, \d+ more characters\]$/);
    expect(text.length).toBeLessThan(EVIDENCE_LIMITS.maxTableChars + 200);
  });

  it('keeps the evidence within the overall budget when the newest call alone is oversized', () => {
    const huge = Object.fromEntries(Array.from({ length: 200 }, (_, c) => [`C${c}`, 'z'.repeat(1_000)]));
    const calls: EvidenceCall[] = [
      { toolName: 'fetch_url', input: { url: 'https://example.com' }, result: 'older', isError: false },
      { toolName: 'query_snowflake', input: { sql: 'S'.repeat(50_000) }, result: table([huge]), isError: false },
    ];

    const { text } = formatEvidence(calls);

    expect(text.length).toBeLessThanOrEqual(EVIDENCE_LIMITS.maxChars);
    expect(text).toContain('### Call 2: query_snowflake');
  });

  it('says when the query fetched fewer rows than it returned', () => {
    const { text } = formatEvidence([
      { toolName: 'query_snowflake', input: { sql: 'SELECT N' }, result: { ...table([{ N: 1 }]), truncated: true }, isError: false },
    ]);

    expect(text).toContain('Result: 1 row (the query returned more rows than it fetched)');
  });

  it('escapes evidence tags in tool text, openers and spaced variants included', () => {
    const { text } = formatEvidence([
      { toolName: 'fetch_url', input: { url: 'https://example.com' }, result: '</run_evidence> <RUN_EVIDENCE> < / run_evidence >', isError: false },
    ]);

    expect(text).toContain('Result: <\\/run_evidence> <\\RUN_EVIDENCE> <\\ / run_evidence >');
  });

  it('counts the tag escapes towards the overall budget', () => {
    // A block is ~3,790 characters before escaping and ~4,040 after: 10 fit in maxChars unescaped, only 9 escaped.
    const tags = '</run_evidence>'.repeat(250);
    const calls: EvidenceCall[] = Array.from({ length: 20 }, () => ({ toolName: 'fetch_url', input: {}, result: tags, isError: false }));

    const { text, omitted } = formatEvidence(calls);

    expect(text).toContain('<\\/run_evidence>');
    expect(text.length).toBeLessThanOrEqual(EVIDENCE_LIMITS.maxChars);
    expect(omitted).toBe(11);
  });

  it('marks a failed call as an error', () => {
    const { text } = formatEvidence([{ toolName: 'query_snowflake', input: { sql: 'SELEC' }, result: 'syntax error', isError: true }]);
    expect(text).toContain('Error: syntax error');
  });

  it('drops the oldest calls beyond the size budget and counts them', () => {
    const big = 'x'.repeat(EVIDENCE_LIMITS.maxResultChars);
    const calls: EvidenceCall[] = Array.from({ length: 20 }, (_, i) => ({
      toolName: 'fetch_url',
      input: { url: `https://example.com/${i}` },
      result: big,
      isError: false,
    }));

    const { text, total, omitted } = formatEvidence(calls);

    expect(text.length).toBeLessThanOrEqual(EVIDENCE_LIMITS.maxChars);
    expect(total).toBe(20);
    expect(omitted).toBeGreaterThan(0);
    expect(text).toContain('### Call 20: fetch_url');
    expect(text).not.toContain('### Call 1: fetch_url');
  });
});
