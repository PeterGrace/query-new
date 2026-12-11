import { readFileSync, readdirSync } from 'node:fs';
import path from 'node:path';
import { describe, expect, it } from 'vitest';

/**
 * These checks return Promise<boolean | ...>. A call missing its `await` is a
 * Promise, which is truthy: `if (!isAdmin(email))` would let everyone through.
 * TypeScript only catches some of these (a Promise in a boolean position
 * compiles), so every call site in src must be awaited.
 */

const CHECKS = ['isAdmin', 'isDisabled', 'canManageTokens', 'selectableModelsFor', 'resolveRequestedModel'];

/** Call sites that legitimately aren't awaited: the definitions themselves. */
const ALLOWED = new Set([
  'src/lib/admin.ts: export async function isAdmin(',
  'src/lib/admin.ts: export async function isDisabled(',
  'src/lib/mcp-server/access.ts: export async function canManageTokens(',
  'src/lib/agent/model-access.ts: export async function selectableModelsFor(',
  'src/lib/agent/model-access.ts: export async function resolveRequestedModel(',
]);

const CALL = new RegExp(`(?<![\\w.])(${CHECKS.join('|')})\\(`, 'g');
// What may directly precede an awaited call: `await isAdmin(`, or an element of
// `await Promise.all([isAdmin(...), ...])`.
const AWAITED = /await\s+$/;
const AWAITED_ALL = /await\s+Promise\.(?:all|allSettled)\(\s*\[/g;

/**
 * Whether `before` ends inside the array of its last `await Promise.all([`.
 * Bracket depth, not the statement end, so a file without semicolons can't
 * stretch an earlier Promise.all over later calls. Brackets in strings or
 * comments can only make it stricter or looser by one array; good enough.
 */
function insideAwaitedAll(before: string): boolean {
  let start = -1;
  for (const m of before.matchAll(AWAITED_ALL)) start = m.index + m[0].length;
  if (start < 0) return false;
  let depth = 1;
  for (const ch of before.slice(start)) {
    if (ch === '[') depth++;
    else if (ch === ']' && --depth === 0) return false;
  }
  return true;
}

function sourceFiles(dir: string): string[] {
  return readdirSync(dir, { recursive: true, encoding: 'utf8' })
    .filter((file) => /\.tsx?$/.test(file) && !/\.test\.tsx?$/.test(file))
    .map((file) => path.join(dir, file));
}

export function unawaitedCalls(file: string, text: string): string[] {
  const found: string[] = [];
  for (const match of text.matchAll(CALL)) {
    const before = text.slice(0, match.index);
    const lineStart = before.lastIndexOf('\n') + 1;
    const line = text.slice(lineStart, match.index + match[0].length).trim();
    if (ALLOWED.has(`${file}: ${line}`)) continue;
    if (AWAITED.test(before) || insideAwaitedAll(before)) continue;
    const lineNo = before.split('\n').length;
    found.push(`${file}:${lineNo}: ${line}`);
  }
  return found;
}

describe('access checks are always awaited', () => {
  it('finds no un-awaited call in src', () => {
    const offenders = sourceFiles('src').flatMap((file) => {
      const rel = file.split(path.sep).join('/');
      return unawaitedCalls(rel, readFileSync(file, 'utf8'));
    });
    expect(offenders).toEqual([]);
  });

  it('flags the forms that would escalate privileges, and accepts awaited ones', () => {
    expect(unawaitedCalls('x.ts', 'if (!isAdmin(email)) deny();')).toHaveLength(1);
    expect(unawaitedCalls('x.ts', 'const ok = canManageTokens(email);')).toHaveLength(1);
    expect(unawaitedCalls('x.ts', 'return resolveRequestedModel(m, user);')).toHaveLength(1);
    expect(unawaitedCalls('x.ts', 'if (!(await isAdmin(email))) deny();')).toEqual([]);
    expect(unawaitedCalls('x.ts', 'return await\n  selectableModelsFor(user);')).toEqual([]);
    expect(unawaitedCalls('x.ts', 'const [a, b] = await Promise.all([isAdmin(x), canManageTokens(x)]);')).toEqual([]);
    expect(unawaitedCalls('x.ts', 'const v = { isAdmin: await isAdmin(email) };')).toEqual([]);
    expect(unawaitedCalls('x.ts', 'user.isAdmin(email)')).toEqual([]);
    expect(unawaitedCalls('x.ts', 'if (isDisabled(email)) signOut();')).toHaveLength(1);
  });

  // Files written without semicolons (src/auth.ts) once let an earlier
  // `await Promise.all([` excuse every later call.
  it('scopes an awaited Promise.all to its own array', () => {
    expect(unawaitedCalls('x.ts', 'const [a] = await Promise.all([foo()])\nif (!isAdmin(email)) deny()')).toHaveLength(1);
    expect(unawaitedCalls('x.ts', 'const [a, b] = await Promise.all([\n  foo([1, 2]),\n  isAdmin(email),\n])')).toEqual([]);
  });
});
