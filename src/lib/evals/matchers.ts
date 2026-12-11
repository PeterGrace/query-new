/**
 * Cases written as plain data (org-authored YAML) can't hold a RegExp, so their
 * matchers are strings. These read them into the RegExps the graders use; a
 * RegExp (TypeScript packs) passes through unchanged. evals.yaml validation
 * (case-schema.ts) reads its strings with the same functions.
 */

const LITERAL = /^\/([\s\S]+)\/([a-z]*)$/;

function escape(s: string): string {
  return s.replace(/[.*+?^${}()|[\]\\]/g, '\\$&');
}

/** The source and flags of a "/pattern/flags" string; null when it isn't written that way. */
export function parseRegexLiteral(text: string): { source: string; flags: string } | null {
  const match = LITERAL.exec(text);
  return match ? { source: match[1], flags: match[2] } : null;
}

/**
 * A "/pattern/flags" string as that RegExp, or null for any other string. The g
 * and y flags are dropped: they make .test() stateful across calls.
 */
function regexLiteral(s: string): RegExp | null {
  const literal = parseRegexLiteral(s);
  return literal ? new RegExp(literal.source, literal.flags.replace(/[gy]/g, '')) : null;
}

/** A SQL pattern: a "/pattern/flags" string, or any other string as a regex source with no flags. */
export function sqlPattern(p: RegExp | string): RegExp {
  return typeof p === 'string' ? (regexLiteral(p) ?? new RegExp(p)) : p;
}

/** An answer fact: a "/pattern/flags" string as that RegExp, any other string as the substring gradeFacts looks for. */
export function factPattern(f: RegExp | string): RegExp | string {
  return typeof f === 'string' ? (regexLiteral(f) ?? f) : f;
}

/** A KPI column: a "/pattern/flags" string, or a plain column name matched exactly, ignoring case. */
export function columnPattern(c: RegExp | string): RegExp {
  return typeof c === 'string' ? (regexLiteral(c) ?? new RegExp(`^${escape(c.trim())}$`, 'i')) : c;
}
