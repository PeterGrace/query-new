import type { GradeResult } from './types';

/** Check that the final answer contains each expected substring / pattern. */
export function gradeFacts(
  finalText: string,
  expectedFacts: (string | RegExp)[],
): GradeResult['checks'] {
  return expectedFacts.map((fact) => {
    const passed =
      typeof fact === 'string'
        ? finalText.toLowerCase().includes(fact.toLowerCase())
        : fact.test(finalText);
    return {
      name: `contains ${fact instanceof RegExp ? fact.toString() : `"${fact}"`}`,
      passed,
      detail: passed ? undefined : 'not found in answer',
    };
  });
}
