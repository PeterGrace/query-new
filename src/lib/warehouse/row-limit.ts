import type { Dialect } from './dialects';
import { SqlRefusedError } from './read-only';
import { asciiUpper, hasUncertainSpace, leadingEmptyStatements, leadingWord, sourceIndex, withDialectSpaces, type IdentifierChars, type ScanResult } from './sql-lexer';

// Caps a query's rows in SQL, for adapters whose engine has no server-side row
// limit or cursor (Redshift, ClickHouse). Postgres reads n+1 rows from a
// cursor, BigQuery pages its job results and Databricks sends row_limit, so
// they don't rewrite SQL. Works on the masked text from the read-only check,
// so a LIMIT inside a string, comment, CTE or subquery doesn't count.

const SET_OPERATORS = new Set(['UNION', 'INTERSECT', 'EXCEPT', 'MINUS']);

export type TopLevelLimit =
  /** The outermost query returns at most this many rows; `span` is where the number sits in the masked SQL. */
  | { kind: 'capped'; rows: number; span?: [number, number] }
  /**
   * It has a LIMIT, FETCH or TOP that isn't a plain number cap: LIMIT ALL, a
   * parameter, an expression (1+n, 1e9, 0x10), a percentage (10%, 10 PERCENT),
   * WITH TIES, LIMIT n BY.
   */
  | { kind: 'other' }
  | { kind: 'none' };

type LimitPattern =
  | 'token' | 'word' | 'plain' | 'comma' | 'offset' | 'top' | 'afterSelect' | 'fetchCap' | 'offsetCap'
  | 'limitOperand' | 'fetchOperand' | 'topOperand' | 'exceptQuery';
const limitPatternCache = new WeakMap<IdentifierChars, Record<LimitPattern, RegExp>>();

// A cap is a plain number only when the clause ends right after it; anything
// else (%, PERCENT, e9, x7f, +1, BY, WITH TIES, SETTINGS) is read as `other`.
// Matched against the masked SQL in asciiUpper, so a keyword is ASCII and ends
// where the dialect's names do (OFFSETé is a name, not OFFSET), and `\s` is a
// space in the dialect (UNION\u200bALL is UNION ALL to ClickHouse).
function limitPatterns(names: IdentifierChars) {
  let patterns = limitPatternCache.get(names);
  if (!patterns) {
    const end = `(?![${names.part}])`;
    const capEnd = String.raw`(?=\s*(?:$|OFFSET${end}|\)|;))`;
    const spaced = (source: string, flags = 'u') => new RegExp(withDialectSpaces(source, names), flags);
    patterns = {
      token: new RegExp(`[()]|[${names.part}]+`, 'gu'),
      // Words only: not numbers or $-placeholders.
      word: new RegExp(`^(?![0-9$])[${names.start}]`, 'u'),
      plain: spaced(String.raw`^(\s*)(\d+)${capEnd}`),
      comma: spaced(String.raw`^(\s*\d+\s*,\s*)(\d+)${capEnd}`),
      offset: spaced(String.raw`^\s*OFFSET${end}`),
      top: spaced(String.raw`^(\s+)(\d+)(?=\s)(?!\s+PERCENT${end})`),
      afterSelect: spaced(String.raw`(?<![${names.part}])SELECT\s+(?:(?:DISTINCT|ALL)\s+)?$`),
      fetchCap: spaced(String.raw`^(\s*(?:FIRST|NEXT)\s+)(\d+)?\s*ROWS?\s+ONLY(?=\s*(?:$|\)|;))`),
      offsetCap: spaced(String.raw`^\s*OFFSET\s+\d+(?=\s*(?:$|\)|;))`),
      // RowLimitSyntax.unreservedCapWords: what makes LIMIT, FETCH, TOP and EXCEPT clause words.
      limitOperand: spaced(String.raw`^\s*(?:\d|\?|:[A-Za-z0-9_]|\$[A-Za-z0-9_]|''|NULL${end})`),
      fetchOperand: spaced(String.raw`^\s*(?:(?:FIRST|NEXT)${end}\s*)?(?:\d|\?|:[A-Za-z0-9_]|\$[A-Za-z0-9_]|''|NULL${end})`),
      topOperand: spaced(String.raw`^\s+\d`),
      exceptQuery: spaced(String.raw`^\s*(?:(?:SELECT|ALL|WITH)${end}|\()`),
    };
    limitPatternCache.set(names, patterns);
  }
  return patterns;
}

function capAt(match: RegExpExecArray | null, after: number): TopLevelLimit | null {
  if (!match) return null;
  if (match[2] === undefined) return { kind: 'capped', rows: 1 };
  const start = after + match[1].length;
  return { kind: 'capped', rows: Number(match[2]), span: [start, start + match[2].length] };
}

/** The outermost query's own row cap, from the masked SQL (sql-lexer.ts). */
export function topLevelRowLimit(masked: string, dialect: Dialect): TopLevelLimit {
  return scanTopLevel(masked, dialect).limit;
}

function scanTopLevel(masked: string, dialect: Dialect): { limit: TopLevelLimit; setOperation: boolean } {
  const patterns = limitPatterns(dialect.lex.identifier);
  // asciiUpper keeps every index, so spans found in it hold for `masked`.
  const upper = asciiUpper(masked);
  // LIMIT\u200b5 is a cap or an alias, TOP\u200b5 * x a cap or a product: only a wrap caps both readings.
  // With keepOwnCap the fetch caps either way, so the space is read as one: a misread costs a syntax error at most.
  if (!dialect.rowLimit.keepOwnCap && hasUncertainSpace(masked, dialect.lex.identifier)) return { limit: { kind: 'other' }, setOperation: false };
  let depth = 0;
  let found: TopLevelLimit = { kind: 'none' };
  let setOperation = false;
  for (const token of upper.matchAll(patterns.token)) {
    const word = token[0];
    if (word === '(') depth++;
    else if (word === ')') depth = Math.max(0, depth - 1);
    // Words only, and not a path segment (t.limit, v:top).
    if (depth > 0 || !patterns.word.test(word) || /[.:]/.test(upper[token.index - 1] ?? '')) continue;
    const after = upper.slice(token.index + word.length);
    if (dialect.rowLimit.unreservedCapWords && !isClauseWord(word, after, patterns)) continue;
    // By the keyword alone, whatever the branch after it starts with (FROM t SELECT x, VALUES, TABLE):
    // a name spelled like one (* EXCEPT col) only costs a wrap, which still caps.
    if (SET_OPERATORS.has(word)) {
      // A cap before a set operator caps one branch only.
      setOperation = true;
      found = { kind: 'none' };
    } else if (word === 'LIMIT') {
      const at = token.index + word.length;
      const cap = (dialect.rowLimit.limitComma ? capAt(patterns.comma.exec(after), at) : null) ?? capAt(patterns.plain.exec(after), at);
      // After LIMIT n OFFSET m the clause must end too (not LIMIT n OFFSET m BY x, WITH TIES, ROWS ...).
      const rest = cap?.kind === 'capped' && cap.span ? upper.slice(cap.span[1]) : '';
      const offsetOk = !patterns.offset.test(rest) || patterns.offsetCap.test(rest);
      found = cap && offsetOk ? cap : { kind: 'other' };
    } else if (word === 'FETCH' && dialect.rowLimit.fetchFirst) {
      found = capAt(patterns.fetchCap.exec(after), token.index + word.length) ?? { kind: 'other' };
    } else if (word === 'TOP' && dialect.rowLimit.top && !setOperation && patterns.afterSelect.test(upper.slice(0, token.index))) {
      found = capAt(patterns.top.exec(after), token.index + word.length) ?? { kind: 'other' };
    }
  }
  return { limit: found, setOperation };
}

// For RowLimitSyntax.unreservedCapWords: whether `word` is a clause here, not a name.
function isClauseWord(word: string, after: string, patterns: Record<LimitPattern, RegExp>): boolean {
  if (word === 'LIMIT') return patterns.limitOperand.test(after);
  if (word === 'FETCH') return patterns.fetchOperand.test(after);
  if (word === 'TOP') return patterns.topOperand.test(after);
  if (word === 'EXCEPT') return patterns.exceptQuery.test(after);
  return true;
}

export interface RowLimited {
  sql: string;
  /**
   * appended: `LIMIT n` added after the last code (keeps the query's ORDER BY);
   * replaced: its own cap was a plain number above n, and n took its place (no
   *   subquery, so duplicate column names keep working on MySQL, ER 1060);
   * wrapped: the query became a subquery under `LIMIT n` (its own cap wasn't a plain number,
   *   it's a set operation where a trailing LIMIT caps the last branch only, as on ClickHouse,
   *   or it's a statement that takes no LIMIT but works as a subquery, like DuckDB's PIVOT);
   * unchanged: its own cap is a plain number at most n;
   * kept: it has a cap of its own, takes no LIMIT (RowLimitSyntax.appendLimitStarts), or has a bound of the
   *   database's below n (RowLimitSyntax.appendLimitMax), left as written, on a dialect whose adapter stops
   *   reading at n (RowLimitSyntax.keepOwnCap).
   * Leading empty statements (`;SELECT 1`) are dropped in every mode.
   */
  mode: 'appended' | 'replaced' | 'wrapped' | 'unchanged' | 'kept';
}

const LIMITABLE = new Set(['SELECT', 'WITH', 'VALUES', 'TABLE', 'FROM']);

/** Whether the masked `code` opens with one of `starts`, each a run of words (`SHOW TERSE TABLES`), as asciiUpper spells them. */
function opensWith(code: string, starts: readonly string[], names: IdentifierChars): boolean {
  const upper = asciiUpper(code);
  return starts.some((start) => new RegExp(withDialectSpaces(String.raw`^\s*${start.split(' ').join(String.raw`\s+`)}(?![${names.part}])`, names), 'u').test(upper));
}

/**
 * `sql` capped at `limit` rows. Pass limit = the rows wanted + 1 to learn
 * whether there were more. `scan` is the read-only check's scan of `sql`.
 * Throws SqlRefusedError for a statement it can't cap (SHOW on Redshift,
 * EXPLAIN): every result is capped, none passes through uncapped.
 */
export function applyRowLimit(sql: string, scan: ScanResult, dialect: Dialect, limit: number): RowLimited {
  if (!Number.isInteger(limit) || limit < 1) throw new Error(`Invalid row limit: ${limit}`);
  // The guard skips empty statements, so `;SELECT TOP 5 ...` must reach the checks below too.
  const lead = leadingEmptyStatements(scan.masked, dialect.lex.identifier);
  // Comments before the first code stay unless an empty statement is among them (`-- revenue by day\nSELECT ...`).
  const from = scan.masked.slice(0, lead).includes(';') ? sourceIndex(scan, lead) : 0;
  const body = sql.slice(from, scan.codeEnd);
  const wrapped: RowLimited = { sql: `SELECT * FROM (\n${body}\n) AS qn_row_limit\nLIMIT ${limit}`, mode: 'wrapped' };
  const first = leadingWord(scan.masked.slice(lead), dialect.lex.identifier);
  if (first && dialect.rowLimit.wrapStarts?.includes(first)) return wrapped;
  const appendOnly = first !== undefined && (dialect.rowLimit.appendStarts?.includes(first) ?? false);
  const refused = () => new SqlRefusedError(`its rows can't be capped on ${dialect.label} (it starts with ${first ?? 'no keyword'}); query the same information with SELECT`);
  if (!first || (!LIMITABLE.has(first) && !appendOnly)) throw refused();
  const { limit: own, setOperation } = scanTopLevel(scan.masked, dialect);
  if (dialect.rowLimit.keepOwnCap) {
    const { appendLimitStarts, appendLimitMax } = dialect.rowLimit;
    const takesLimit = !appendOnly || !appendLimitStarts || opensWith(scan.masked.slice(lead), appendLimitStarts, dialect.lex.identifier);
    const max = first === undefined ? undefined : appendLimitMax?.[first];
    const kept = !takesLimit || own.kind !== 'none' || (max !== undefined && limit > max);
    return kept ? { sql: sql.slice(from), mode: 'kept' } : { sql: `${body}\nLIMIT ${limit}`, mode: 'appended' };
  }
  if (setOperation && dialect.rowLimit.limitBindsLastSetBranch) {
    if (appendOnly) throw refused();
    return wrapped;
  }
  if (own.kind === 'capped' && own.rows <= limit) return { sql: sql.slice(from), mode: 'unchanged' };
  if (own.kind === 'capped' && own.span) {
    const [start, end] = own.span.map((at) => sourceIndex(scan, at));
    return { sql: `${sql.slice(from, start)}${limit}${sql.slice(end)}`, mode: 'replaced' };
  }
  if (own.kind === 'none') return { sql: `${body}\nLIMIT ${limit}`, mode: 'appended' };
  if (appendOnly) throw refused();
  return wrapped;
}
