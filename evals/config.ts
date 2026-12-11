/**
 * Shared configuration for the eval harness.
 *
 * Environment (loaded from `.env.local` by evals/harness/setup-env.ts):
 *   ANTHROPIC_API_KEY   – required, drives the agent + the judge
 *   DATABASE_*          – required, the dev Postgres the harness seeds/reads
 *   SNOWFLAKE_*         – optional, the read-only connection for data-quality cases
 *   AGENT_MODEL         – optional, override the agent model under test
 *   JUDGE_MODEL         – optional, override the grader model (default Haiku)
 *   ROUTING_VERIFY_ANSWER – optional, `0` turns off the routing answer check (on by default)
 */

/**
 * Every case run owns a fresh `eval+<uuid>@<domain>` profile that is deleted
 * after the run. Profiles are per-case (not shared) so user-keyed state — the
 * agent's `memory` files above all — can't leak from one run to the next; see
 * evals/harness/seed.ts. Profiles orphaned by a run that died before its cleanup
 * are removed at the start of the next suite; see evals/harness/cleanup.ts.
 * The domain is the eval org's first allowedEmailDomains entry, read from its
 * stored org config (evals/harness/profile-domain.ts): workflow-app access
 * (getWorkflowRole) refuses an email outside them, owners included, so builder
 * edits would fail. Packs allow different domains (packs/acme: example.com), so
 * it can't be one constant.
 */
export function evalProfileEmailDomain(allowedEmailDomains: readonly string[] | undefined): string {
  const domain = allowedEmailDomains?.[0];
  if (!domain) {
    throw new Error('[eval] The eval org allows no email domains (org.allowedEmailDomains), so an eval profile could not edit the apps it builds.');
  }
  return domain;
}

/**
 * Model used by the LLM judge. Cheap + fast; not the model under test. Bolt takes only its tier
 * aliases, so set JUDGE_MODEL=standard and ANSWER_JUDGE_MODEL=max when evals run there.
 */
export const JUDGE_MODEL = process.env.JUDGE_MODEL ?? 'claude-haiku-4-5';

/**
 * Model used by the reference-SQL answer check (see answerCheckEnabled). Deliberately stronger than
 * JUDGE_MODEL: Haiku contradicted itself on that task ("the totals match ... however the breakdown
 * contradicts the reference") and failed matching answers, while Sonnet was consistent. Bedrock has no
 * Sonnet (see provider-config.ts), so set ANSWER_JUDGE_MODEL=claude-opus-5-5 when evals run there; a
 * failed judge call skips the check with a warning instead of scoring the agent.
 */
export const ANSWER_JUDGE_MODEL = process.env.ANSWER_JUDGE_MODEL ?? 'claude-sonnet-5-5';

/**
 * Whether routing cases also run their `expected_sql` and judge the agent's figures against it.
 * On by default: routing alone only says where the agent looked, and a run can query the right
 * table and still report wrong numbers. `ROUTING_VERIFY_ANSWER=0` (or `false`) turns it off, e.g.
 * for a quick routing-only pass without the extra Snowflake query and judge call per case.
 */
export function answerCheckEnabled(env = process.env.ROUTING_VERIFY_ANSWER): boolean {
  return !['0', 'false'].includes((env ?? '').trim().toLowerCase());
}

/** The model the agent runs with (mirrors run-manager / zidane default). */
export const AGENT_MODEL = process.env.AGENT_MODEL ?? 'claude-opus-5-5';

/** Default relative tolerance and pass threshold: shared with the app's graders. */
export { DEFAULT_PASS_THRESHOLD, DEFAULT_TOLERANCE } from '@/lib/evals/types';
