/**
 * Transport / capacity failures that say nothing about the agent under test.
 *
 * A failed run scores 0 (see grade.ts), so an API hiccup mid-run reads exactly
 * like a routing miss in the report. It happens: one full routing run had 7
 * failed cases, and 6 of them had ALREADY reached the correct primary table
 * (`Overloaded` = 529, `terminated` = the response stream dropped mid-flight)
 * — a rerun 35 minutes later scored all 7 clean. Those are the cases that made
 * the suite look flaky, so they are retried here and, if they still fail,
 * labelled `infraFailure` so the report can tell them from real misses.
 */
const RETRYABLE_RUN_ERRORS: RegExp[] = [
  /overloaded/i, // Anthropic 529
  /\bterminated\b/i, // undici: response stream dropped mid-run
  /socket hang ?up/i,
  /econnreset|econnrefused|epipe|etimedout|enetunreach|eai_again/i,
  /fetch failed/i,
  /\b(?:429|500|502|503|504|529)\b/,
  /rate.?limit/i,
  /timed? ?out/i,
  /service unavailable|bad gateway|internal server error/i,
];

/** Does this run error look like infrastructure rather than agent behaviour? */
export function isRetryableRunError(error?: string): boolean {
  if (!error) return false;
  return RETRYABLE_RUN_ERRORS.some((re) => re.test(error));
}

/** Extra attempts granted to a case whose run died on a transport error. */
export const INFRA_RETRIES = Math.max(0, Number(process.env.EVAL_INFRA_RETRIES ?? 1));

/** Pause before a retry so a capacity error has a chance to clear. */
export const RETRY_DELAY_MS = Math.max(0, Number(process.env.EVAL_INFRA_RETRY_DELAY_MS ?? 10_000));
