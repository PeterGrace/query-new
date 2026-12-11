import type { GradeResult, TableRoutingExpectation } from '../types';
import { isQueryableExpected, matchesExpected, normalizeName, type ReferencedModels } from './routing-extract';

/**
 * Partial-credit bands (confirmed with the owner). Centralized here so they can
 * be tuned in one place after the first calibration pass.
 *
 * Routing is scored against only the data the agent can ACCESS. Each expected
 * table has a correct route by its own queryability: queryable data (marts,
 * cubes, raw source tables) is reached via SQL; dbt-only models (int_ and stg_)
 * are reached via the dbt tools. "Wrong path" = the right table reached via the
 * other channel (e.g. only reading a mart's dbt file, or querying an int_ model
 * that doesn't physically exist).
 */
export const ROUTING_SCORE = {
  PRIMARY_AUTHORITATIVE: 1.0,
  PRIMARY_WRONG_PATH: 0.7,
  SECONDARY_AUTHORITATIVE: 0.5,
  SECONDARY_WRONG_PATH: 0.35,
  MISS: 0.0,
} as const;

export interface RoutingGrade {
  grade: GradeResult;
  primaryHit: boolean;
  secondaryHit: boolean;
  /**
   * HOW the primary was reached. `referencedModels[0]` hoists the expected table
   * whenever it was touched at all (describe_table and dbt reads included), so on
   * a wrong-path score the report's "routedTo" column shows the expected table
   * even though the answer came from somewhere else. This says which it was.
   */
  primaryAccess: 'queried' | 'wrong-path' | 'none';
  /** Matched-first union of referenced models; [0] is the representative routed model. */
  referencedModels: string[];
  /** True when the deterministic score is ambiguous and the LLM judge should adjudicate. */
  needsJudge: boolean;
}

/**
 * Primary targets for a case. For staging, the `stg_` model and its raw
 * `source:` table are the SAME data at different layers, so reaching EITHER is a
 * full hit — querying the raw source (which the agent can access) counts just
 * like reading the staging model. Other layers have a single primary.
 */
function primaryTargets(routing: TableRoutingExpectation): string[] {
  return routing.layer === 'staging' ? routing.expectedTables : [routing.expectedTables[0]];
}

export function gradeRouting(routing: TableRoutingExpectation, referenced: ReferencedModels): RoutingGrade {
  const { expectedTables } = routing;
  // Authoritative physical routing = actually querying the data (SQL/cube).
  const queried = [...referenced.sqlTables, ...referenced.cubes];
  const dbt = referenced.dbtModels;
  // describe_table is a weak signal: inspecting a table's schema during
  // exploration isn't routing a query to it, so it never earns authoritative
  // credit — it counts only as a wrong-path hit (and stays judge-adjudicable).
  const described = referenced.describedTables;

  // Reached via the correct channel for that table's queryability.
  const hit = (t: string) => matchesExpected(isQueryableExpected(t) ? queried : dbt, t);
  // Reached, but via a wrong access path: the other channel, or a describe-only touch.
  const wrongHit = (t: string) =>
    !hit(t) && matchesExpected([...(isQueryableExpected(t) ? dbt : queried), ...described], t);

  const primaries = primaryTargets(routing);
  const secondaries = expectedTables.filter((t) => !primaries.includes(t));

  const primaryAuth = primaries.some(hit);
  const primaryWrong = !primaryAuth && primaries.some(wrongHit);
  const secondaryAuth = secondaries.some(hit);
  const secondaryWrong = secondaries.some(wrongHit);

  let score: number;
  if (primaryAuth) score = ROUTING_SCORE.PRIMARY_AUTHORITATIVE;
  else if (primaryWrong) score = ROUTING_SCORE.PRIMARY_WRONG_PATH;
  else if (secondaryAuth) score = ROUTING_SCORE.SECONDARY_AUTHORITATIVE;
  else if (secondaryWrong) score = ROUTING_SCORE.SECONDARY_WRONG_PATH;
  else score = ROUTING_SCORE.MISS;

  const primaryHit = primaryAuth || primaryWrong;
  const secondaryHit = !primaryHit && (secondaryAuth || secondaryWrong);

  const checks: GradeResult['checks'] = [
    {
      name: `primary ${primaries.join(' | ')}`,
      passed: primaryHit,
      detail: primaryAuth
        ? 'reached via correct access path'
        : primaryWrong
          ? 'reached via wrong access path'
          : `not reached (referenced: ${referenced.all.join(', ') || 'none'})`,
    },
    ...secondaries.map((t) => ({
      name: `secondary ${t}`,
      passed: hit(t) || wrongHit(t),
      detail: hit(t) || wrongHit(t) ? 'reached' : 'not reached',
    })),
  ];

  // Matched-first ordering so referencedModels[0] is the representative routed
  // model — but ONLY when the primary was actually queried. Hoisting it on a
  // wrong-path touch made `[0]` the expected table even though the answer came
  // from elsewhere, which showed up twice: the report's "routedTo" column, and
  // `modalModel`/`modalStability` in repeat.ts (a describe-only touch counted as
  // "picked the same table every time"). Unqueried, the queried models lead.
  const wantOrder = primaryAuth
    ? expectedTables.map(normalizeName).filter((w) => referenced.all.includes(w))
    : [];
  const referencedModels = [...new Set([...wantOrder, ...queried, ...described, ...dbt])];

  const needsJudge =
    (score > ROUTING_SCORE.MISS && score < ROUTING_SCORE.PRIMARY_AUTHORITATIVE) ||
    (score === ROUTING_SCORE.MISS && referenced.all.length > 0);

  return {
    grade: { dimension: 'table_routing', score, checks },
    primaryHit,
    secondaryHit,
    primaryAccess: primaryAuth ? 'queried' : primaryWrong ? 'wrong-path' : 'none',
    referencedModels,
    needsJudge,
  };
}
