import type { EvalCaseSpec } from './case-schema';
import type { GradableCase, KpiExpectation } from './types';

/**
 * An evals.yaml case as the shared graders read it: the mapping documented at
 * the top of case-schema.ts. Matcher strings stay strings; the graders read
 * them (matchers.ts). The case's history goes to the run, not the graders.
 */
export function toGradableCase(spec: EvalCaseSpec): GradableCase {
  const tools = spec.expect?.tools;
  return {
    id: spec.id,
    mode: 'analytics',
    prompt: spec.question,
    ...(tools && {
      expectTools: {
        ...(tools.mustCall && { mustCall: tools.mustCall }),
        ...(tools.mustNotCall && { mustNotCall: tools.mustNotCall }),
        ...(tools.sqlMustMatch && { sqlMustMatch: tools.sqlMustMatch }),
      },
    }),
    ...(spec.expect?.facts && { expectedFacts: spec.expect.facts }),
    ...(spec.expect?.kpis && {
      expectKpis: spec.expect.kpis.map((k): KpiExpectation => {
        const common = { name: k.name, column: k.column, tolerance: { rel: k.tolerance } };
        return k.referenceSql !== undefined
          ? { ...common, referenceSql: { sql: k.referenceSql, ...(k.connection !== undefined && { connection: k.connection }) } }
          : { ...common, value: k.value! };
      }),
    }),
    ...(spec.rubric !== undefined && { judgeRubric: spec.rubric }),
    weight: spec.weight,
    passThreshold: spec.passThreshold,
  };
}
