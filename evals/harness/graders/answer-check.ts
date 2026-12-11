import type Anthropic from '@anthropic-ai/sdk';
import type snowflake from 'snowflake-sdk';
import { ANSWER_JUDGE_MODEL } from '../../config';
import type { EvalTrace } from '../types';
import { runReferenceQuery } from '../snowflake';
import { describeWidgetWrites, extractWidgetWrites } from '@/lib/evals/widgets';
import { SINGLE_ORG_ID } from '@/lib/db/schema';
import { buildAnthropicClient, getLlmProviderConfig, resolveModelId } from '@/lib/agent/provider-config';

// Built per call so the pure parser stays importable (and unit-testable) without API credentials.

/**
 * Rows beyond this are cut from the judge prompt. It must cover any real reference result: at 25 a
 * 37-row result lost 12 rows and the judge accused the agent of inventing campaigns that were in them.
 */
export const MAX_REFERENCE_ROWS = 1000;

export interface AnswerVerdict {
  verdict: 'correct' | 'partial' | 'incorrect';
  /** correct→1.0, partial→0.5, incorrect→0.0. */
  score: number;
  rationale: string;
  usage: { input: number; output: number };
}

const VERDICT_SCORE: Record<AnswerVerdict['verdict'], number> = { correct: 1, partial: 0.5, incorrect: 0 };

export interface ReferenceResult {
  sql: string;
  rows: Record<string, unknown>[];
  truncated: boolean;
  /** Total rows the query returned (rows may be cut to MAX_REFERENCE_ROWS for the prompt). */
  rowCount: number;
  /** Exact sum of every numeric column over ALL rows, so the judge never has to add them up itself. */
  totals: Record<string, number>;
}

/**
 * Column sums over every row. An LLM asked to add 94 numbers gets a different wrong total on each
 * attempt (it claimed $131K and $132.5K for a column that sums to $112.4K), so we hand it the answer.
 * Only columns that are numeric in every non-null row are totalled; nothing is summed for a lone row.
 */
/**
 * Columns whose values cannot be added across rows: distinct counts (the same person is in several rows), rates,
 * shares, averages and unit costs. Totalling them hands the judge a number that means nothing; it once compared
 * an agent's 267K distinct people with 938K, the sum of per-experiment distinct counts.
 */
const NOT_ADDITIVE = /distinct|unique|rate|pct|percent|ratio|share|avg|average|mean|median|ctr|cpc|cpm|cac|arpu|per_|_per|score|sentiment/i;

export function columnTotals(rows: Record<string, unknown>[]): Record<string, number> {
  if (rows.length < 2) return {};
  const totals: Record<string, number> = {};
  for (const col of Object.keys(rows[0])) {
    if (NOT_ADDITIVE.test(col)) continue;
    let sum = 0;
    let seen = false;
    let numeric = true;
    for (const row of rows) {
      const v = row[col];
      if (v === null || v === undefined) continue;
      if (typeof v !== 'number') {
        numeric = false;
        break;
      }
      sum += v;
      seen = true;
    }
    if (numeric && seen) totals[col] = Math.round(sum * 100) / 100;
  }
  return totals;
}

/** Execute a case's reference SQL; null when there is no Snowflake connection. Throws if the query fails. */
export async function executeReferenceSql(
  conn: snowflake.Connection | null,
  sql: string,
): Promise<ReferenceResult | null> {
  if (!conn) return null;
  const rows = await runReferenceQuery(conn, sql);
  return {
    sql,
    rows: rows.slice(0, MAX_REFERENCE_ROWS),
    truncated: rows.length > MAX_REFERENCE_ROWS,
    rowCount: rows.length,
    totals: columnTotals(rows),
  };
}

/**
 * Judge whether the agent's reported figures agree with the reference query's
 * result. This grades the NUMBERS, which the routing judge deliberately ignores:
 * reaching the right cube says nothing about whether the answer built on it is right.
 */
export async function judgeAnswerAgainstReference(
  question: string,
  trace: EvalTrace,
  reference: ReferenceResult,
): Promise<AnswerVerdict> {
  // A dashboard run answers with the widgets it saved as well as its reply.
  const widgets = extractWidgetWrites(trace);
  const widgetBlock =
    widgets.length > 0 ? `\n\nDASHBOARD WIDGETS THE AGENT SAVED:\n${describeWidgetWrites(widgets)}` : '';

  const prompt = `You are checking an AI data analyst's reported numbers against a trusted reference query. Be strict and objective.

TODAY: ${new Date().toISOString().slice(0, 10)} (UTC). The reference query was executed today.

QUESTION:
${question}

REFERENCE SQL (a reference answer, not the only valid query):
${reference.sql}

REFERENCE RESULT (computed just now${reference.truncated ? `; ONLY the first ${MAX_REFERENCE_ROWS} rows are shown, so a value missing from this list is not evidence that the agent made it up` : ''}):
${JSON.stringify(reference.rows)}

${Object.keys(reference.totals).length > 0 ? `COLUMN TOTALS of exactly these ${reference.rowCount} reference rows (exact sums, so you do not have to add them yourself). Use them ONLY to check a figure the answer states as a total over this same set of rows. If the query keeps just the top N, one date or one segment, these are subset totals: they are NOT company-wide totals and must not be compared with an agent's company-wide figure:\n${JSON.stringify(reference.totals)}\n\n` : ''}AGENT'S FINAL ANSWER:
${trace.finalText || '(the agent produced no final text)'}${widgetBlock}

RULES:
- MATCHING: a reported figure matches if it is within 1% of the reference figure (rounding like "$26.75M" is fine). A figure within 1% is correct: never mark it wrong for the small difference, and do not penalise the agent's own rounding (for example table rows that do not add up exactly to a stated total). For small whole-number counts (reference value under 100), a difference of 1 also matches, since 14 against 13 is 7.7% only because the count is small; a difference of 2 or more does not.
- SCOPE: the reference result can be a subset: the top N rows, one date, one segment. If the agent reports a broader figure (a company-wide total) but also states the reference-basis figures, it is correct. Do not compare an agent total with the sum of a subset of reference rows unless the question asks for that sum. Likewise, if the agent reports a subtotal over a subset (for example paid campaigns only) that differs from the sum of ALL reference rows, compare the per-row figures instead.
- DATES: the reference was computed today (see TODAY below). Relative phrases in the question ("last month", "this year", "the last 30 days", "right now") are relative to that date, so an answer labelled with the matching calendar period (for example "September 2026" when today is in October 2026) is on the same basis.
- EXTRA CONTENT: additional periods, rows, breakdowns, caveats, trends or alternative views are fine as long as the figures the question asks for match, even when the extra analysis tells a different story or argues the headline is a snapshot, not a rate. An answer is wrong only if its headline figures contradict the reference, never because of what it adds.
- UNVERIFIABLE EXTRAS: columns, derived metrics, shares or growth rates that the reference result does not contain (for example 'variants seen' or 'exposures per person') cannot be checked against it. Ignore them. They are never a reason to mark an answer incorrect or partial; judge only the figures the reference can verify.
- DIFFERENT BASIS: an answer on a different basis (another date, window, population or definition) whose headline figure does not match the reference is at most "partial", even when the agent explains its choice; judge it "correct" only if the reference-basis figures also appear in the answer, clearly labelled.
- Judge ONLY the figures the answer reports (and the values visible in saved widgets) against the reference result. Do not mark an answer wrong because of how its queries or widgets are built, or speculate that a filter "will" or "might" produce wrong numbers: if the reported figures match the reference, they are correct.
- Do not penalise style or length.
- "incorrect": the headline figures are wrong or missing, or contradict the reference.

Respond with ONLY a JSON object, no prose, in exactly this form:
{"verdict":"correct"|"partial"|"incorrect","rationale":"<at most two short sentences naming the figures compared>"}`;

  const llm = await getLlmProviderConfig(SINGLE_ORG_ID);
  const client = await buildAnthropicClient(llm, {}, ANSWER_JUDGE_MODEL);
  const response = await client.messages.create({
    model: resolveModelId(ANSWER_JUDGE_MODEL, llm),
    max_tokens: 1500, // a verbose judge cut off mid-JSON used to be scored 'incorrect'
    messages: [{ role: 'user', content: prompt }],
  });
  const text = response.content
    .filter((b): b is Anthropic.TextBlock => b.type === 'text')
    .map((b) => b.text)
    .join('');
  return parseAnswerVerdict(text, { input: response.usage.input_tokens, output: response.usage.output_tokens });
}

/**
 * Re-asks the judge before a non-correct verdict stands. The judge model takes no `temperature`
 * (sampling params are a 400 on current models), so the same answer can flip between partial and
 * correct: re-grading 20 saved answers 3 times on 2026-10-14 flipped 2 of them. A "correct"
 * verdict stands as is; anything else gets `extraVotes` more calls and the majority wins, with
 * "partial" breaking a three-way tie. Usage is summed over every call.
 */
export async function confirmAnswerVerdict(
  judge: () => Promise<AnswerVerdict>,
  extraVotes = 2,
): Promise<AnswerVerdict & { votes: AnswerVerdict['verdict'][] }> {
  const first = await judge();
  if (first.verdict === 'correct' || extraVotes <= 0) return { ...first, votes: [first.verdict] };
  const all = [first, ...(await Promise.all(Array.from({ length: extraVotes }, judge)))];
  const counts = new Map<AnswerVerdict['verdict'], number>();
  for (const v of all) counts.set(v.verdict, (counts.get(v.verdict) ?? 0) + 1);
  const top = Math.max(...counts.values());
  const leaders = [...counts.keys()].filter((k) => counts.get(k) === top);
  const winner = leaders.length === 1 ? leaders[0] : 'partial';
  const chosen = all.find((v) => v.verdict === winner) ?? { ...first, verdict: winner, score: VERDICT_SCORE[winner] };
  const usage = all.reduce((u, v) => ({ input: u.input + v.usage.input, output: u.output + v.usage.output }), { input: 0, output: 0 });
  return { ...chosen, usage, votes: all.map((v) => v.verdict) };
}

export function parseAnswerVerdict(text: string, usage: { input: number; output: number }): AnswerVerdict {
  try {
    const match = text.match(/\{[\s\S]*\}/);
    if (match) {
      const parsed = JSON.parse(match[0]) as { verdict?: string; rationale?: string };
      if (parsed.verdict === 'correct' || parsed.verdict === 'partial' || parsed.verdict === 'incorrect') {
        return { verdict: parsed.verdict, score: VERDICT_SCORE[parsed.verdict], rationale: parsed.rationale ?? '', usage };
      }
    }
  } catch {
    // fall through to the field extraction below
  }
  // Invalid JSON (often an unescaped quote inside the rationale) still carries a usable verdict.
  const v = text.match(/"verdict"\s*:\s*"(correct|partial|incorrect)"/);
  if (v) {
    const verdict = v[1] as AnswerVerdict['verdict'];
    return { verdict, score: VERDICT_SCORE[verdict], rationale: (text.match(/"rationale"\s*:\s*"([\s\S]*)/)?.[1] ?? '').slice(0, 300), usage };
  }
  return { verdict: 'incorrect', score: 0, rationale: `Could not parse judge output: ${text.slice(0, 120)}`, usage };
}
