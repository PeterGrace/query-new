import { asciiUpper, scanSql, sourceIndex, withDialectSpaces, type IdentifierChars, type LexRules, type ScanResult } from './sql-lexer';

// node-sql-parser has no grammar for Snowflake's SEMANTIC_VIEW(...) table
// function, so without this a query on a semantic view skips the guard's parser
// layer. For the parser only: what runs is the SQL as written.

const CLAUSES = new Set(['DIMENSIONS', 'METRICS', 'FACTS', 'WHERE']);

type Clause = 'VIEW' | 'DIMENSIONS' | 'METRICS' | 'FACTS' | 'WHERE';

// A word in a path (metrics.arr, t.where, v:facts) is a name, not a clause.
function inPath(upper: string, at: number, length: number): boolean {
  return /[.:]/.test(upper[at - 1] ?? '') || /^\s*[.:]/.test(upper.slice(at + length));
}

/** The clauses of the SEMANTIC_VIEW call whose `(` ends just before `open` (masked indices), and the index past its `)`; null if it never closes. */
function callClauses(upper: string, open: number, names: IdentifierChars): { parts: [Clause, number, number][]; end: number } | null {
  const token = new RegExp(`[()]|[${names.start}][${names.part}]*`, 'gu');
  token.lastIndex = open;
  const parts: [Clause, number, number][] = [];
  let clause: Clause = 'VIEW';
  let start = open;
  let depth = 0;
  for (let match = token.exec(upper); match; match = token.exec(upper)) {
    const text = match[0];
    if (text === '(') depth++;
    else if (text === ')' && depth > 0) depth--;
    else if (text === ')') {
      parts.push([clause, start, match.index]);
      return { parts, end: match.index + 1 };
    } else if (depth === 0 && CLAUSES.has(text) && !inPath(upper, match.index, text.length)) {
      parts.push([clause, start, match.index]);
      clause = text as Clause;
      start = match.index + text.length;
    }
  }
  return null;
}

/**
 * `sql` with each SEMANTIC_VIEW(view DIMENSIONS ... METRICS ... FACTS ... WHERE ...)
 * as the subquery (SELECT <dimensions, metrics, facts> FROM view WHERE ...), lexed
 * for the parser (ScanResult.parseable), so the parser still reads the rest of the
 * statement. Null when there is no call, or one it can't take apart.
 */
export function semanticViewsAsSubqueries(sql: string, scan: ScanResult, rules: LexRules): string | null {
  const names = rules.identifier;
  const upper = asciiUpper(scan.masked);
  const call = new RegExp(withDialectSpaces(`(?<![${names.part}.:])SEMANTIC_VIEW\\s*\\(`, names), 'gu');
  const source = (from: number, to: number) => sql.slice(sourceIndex(scan, from), sourceIndex(scan, to)).trim();
  const rewrites: { from: number; to: number; text: string }[] = [];
  for (const match of upper.matchAll(call)) {
    // One inside another's arguments isn't Snowflake SQL.
    if (rewrites.length > 0 && match.index < rewrites[rewrites.length - 1].to) return null;
    const clauses = callClauses(upper, match.index + match[0].length, names);
    if (!clauses) return null;
    const view = clauses.parts.filter(([c]) => c === 'VIEW').map(([, a, b]) => source(a, b));
    const items = clauses.parts.filter(([c]) => c !== 'VIEW' && c !== 'WHERE').map(([, a, b]) => source(a, b));
    const where = clauses.parts.filter(([c]) => c === 'WHERE').map(([, a, b]) => source(a, b));
    if (view.length !== 1 || view[0] === '' || items.some((item) => item === '') || where.some((w) => w === '')) return null;
    // Each piece ends its line: a -- comment in one must not swallow the next.
    const text = `(SELECT ${items.length > 0 ? items.join('\n, ') : '*'}\nFROM ${view[0]}\n${where.map((w, i) => `${i === 0 ? 'WHERE' : 'AND'} (${w}\n)\n`).join('')})`;
    rewrites.push({ from: match.index, to: clauses.end, text });
  }
  if (rewrites.length === 0) return null;
  let rewritten = sql;
  for (const { from, to, text } of rewrites.reverse()) {
    rewritten = `${rewritten.slice(0, sourceIndex(scan, from))}${text}${rewritten.slice(sourceIndex(scan, to))}`;
  }
  return scanSql(rewritten, rules)?.parseable ?? null;
}
