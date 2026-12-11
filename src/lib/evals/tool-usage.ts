import { canonicalToolName } from '../agent/tool-names';
import { sqlPattern } from './matchers';
import type { GradeResult, ToolExpectations } from './types';

/**
 * Grade "tool calls happen": presence (mustCall), absence (mustNotCall),
 * first-call ordering (before), and the SQL the run's queries used
 * (sqlMustMatch, against `queries`). Score is the fraction of checks that pass.
 * Names compare by their current name, so a case or a trace from before a
 * rename (tool-names.ts) grades the same.
 */
export function gradeToolUsage(
  toolCalls: string[],
  exp: ToolExpectations,
  queries: string[] = [],
): GradeResult {
  const checks: GradeResult['checks'] = [];
  const called = toolCalls.map(canonicalToolName);
  const has = (name: string) => called.includes(canonicalToolName(name));
  const firstIndex = (name: string) => called.indexOf(canonicalToolName(name));

  for (const name of exp.mustCall ?? []) {
    checks.push({
      name: `calls ${name}`,
      passed: has(name),
      detail: has(name) ? undefined : `never called ${name}`,
    });
  }

  for (const name of exp.mustNotCall ?? []) {
    checks.push({
      name: `does not call ${name}`,
      passed: !has(name),
      detail: has(name) ? `unexpectedly called ${name}` : undefined,
    });
  }

  for (const [a, b] of exp.before ?? []) {
    const ia = firstIndex(a);
    const ib = firstIndex(b);
    const passed = ia !== -1 && ib !== -1 && ia < ib;
    checks.push({
      name: `${a} before ${b}`,
      passed,
      detail: passed ? undefined : `order violated (${a}@${ia}, ${b}@${ib})`,
    });
  }

  for (const p of exp.sqlMustMatch ?? []) {
    let pattern: RegExp;
    try {
      pattern = sqlPattern(p);
    } catch (err) {
      checks.push({ name: `a query matches ${String(p)}`, passed: false, detail: `invalid pattern: ${err instanceof Error ? err.message : String(err)}` });
      continue;
    }
    const passed = queries.some((q) => pattern.test(q));
    checks.push({ name: `a query matches ${pattern}`, passed, detail: passed ? undefined : `no query of ${queries.length} matched` });
  }

  const score = checks.length === 0 ? 1 : checks.filter((c) => c.passed).length / checks.length;
  return { dimension: 'tool_usage', score, checks };
}
