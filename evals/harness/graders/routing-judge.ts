import type Anthropic from '@anthropic-ai/sdk';
import { JUDGE_MODEL } from '../../config';
import type { TableRoutingExpectation } from '../types';
import type { ReferencedModels } from './routing-extract';
import { SINGLE_ORG_ID } from '@/lib/db/schema';
import { buildAnthropicClient, getLlmProviderConfig, resolveModelId, thinkingOffFor } from '@/lib/agent/provider-config';

// Same provider wiring as graders/judge.ts so the grader runs wherever the suite does. Built per call
// so the pure parser stays importable (and unit-testable) without API credentials.

export interface RoutingJudgeVerdict {
  verdict: 'correct' | 'partial' | 'incorrect';
  /** Mapped from verdict: correct→1.0, partial→0.6, incorrect→0.0. */
  score: number;
  rationale: string;
  /** Tokens this judge call cost — grading overhead, not agent-under-test cost. */
  usage: { input: number; output: number };
}

const VERDICT_SCORE: Record<RoutingJudgeVerdict['verdict'], number> = {
  correct: 1.0,
  partial: 0.6,
  incorrect: 0.0,
};

/**
 * LLM backstop for ambiguous routing cases. Judges ONLY whether the agent
 * reached the right data source (not the numbers/SQL), resolving naming
 * variants and equivalent backing tables the deterministic extractor can't.
 * The caller only invokes this on a deterministic near-miss, and uses
 * max(deterministic, judge) — so the judge can rescue but never penalize.
 */
export async function judgeRouting(
  routing: TableRoutingExpectation,
  referenced: ReferencedModels,
  questionPrompt: string,
): Promise<RoutingJudgeVerdict> {
  const prompt = `You are grading whether an AI data analyst ROUTED a question to the correct data source. You are NOT grading the numeric answer or SQL correctness — only whether the agent reached the right dbt model / table.

ROUTING RULES:
- expected_tables[0] is the PRIMARY correct model. The remaining entries are ACCEPTABLE backing/secondary models.
- "marts" models (fact_*/dim_*/cube_*, plus a few un-prefixed reverse-ETL tables) physically exist in Snowflake; the agent reaches them by querying them. Cube models are queried via SEMANTIC_VIEW(<cube> DIMENSIONS ... METRICS ...).
- "intermediate" (int_*) and "staging" (stg_*) models do NOT exist in Snowflake; the ONLY correct way to reach them is via the dbt tools (reading the model file). Querying them directly is a routing error.
- A "source: schema.table" entry refers to the raw upstream source feeding a staging model; reaching either the staging model or that source counts.
- Ignore extra exploratory calls (list_tables, describing unrelated tables). Judge only the destination model(s).

VERDICTS:
- "correct": the agent's referenced models include the primary (or an exact equivalent) via the right channel.
- "partial": it reached only an acceptable secondary model, or reached the right model via the wrong access path.
- "incorrect": it did not reach any expected model.

CASE
question: ${questionPrompt}
layer: ${routing.layer}
expected_tables (primary first): ${JSON.stringify(routing.expectedTables)}
why this is the right source: ${routing.rationale}

MODELS THE AGENT ACTUALLY USED
queried tables: ${JSON.stringify(referenced.sqlTables)}
semantic-view cubes: ${JSON.stringify(referenced.cubes)}
described tables: ${JSON.stringify(referenced.describedTables)}
dbt models read: ${JSON.stringify(referenced.dbtModels)}

Respond with ONLY a JSON object, no prose, in exactly this form:
{"verdict":"correct"|"partial"|"incorrect","rationale":"<one sentence>"}`;

  const llm = await getLlmProviderConfig(SINGLE_ORG_ID);
  const client = await buildAnthropicClient(llm, {}, JUDGE_MODEL);
  const graderModel = resolveModelId(JUDGE_MODEL, llm);
  const response = await client.messages.create({
    model: graderModel,
    max_tokens: 1500, // a verbose judge cut off mid-JSON failed to parse (Haiku 5.5 rationales run long)
    ...thinkingOffFor(graderModel),
    messages: [{ role: 'user', content: prompt }],
  });

  const text = response.content
    .filter((b): b is Anthropic.TextBlock => b.type === 'text')
    .map((b) => b.text)
    .join('');

  const usage = { input: response.usage.input_tokens, output: response.usage.output_tokens };
  return parseVerdict(text, usage);
}

export function parseVerdict(text: string, usage: { input: number; output: number }): RoutingJudgeVerdict {
  try {
    const match = text.match(/\{[\s\S]*\}/);
    if (match) {
      const parsed = JSON.parse(match[0]) as { verdict?: string; rationale?: string };
      const verdict = (['correct', 'partial', 'incorrect'] as const).includes(parsed.verdict as never)
        ? (parsed.verdict as RoutingJudgeVerdict['verdict'])
        : 'incorrect';
      return { verdict, score: VERDICT_SCORE[verdict], rationale: parsed.rationale ?? '', usage };
    }
  } catch {
    // fall through to the field extraction below
  }
  // Invalid JSON still carries a usable verdict: Haiku 5.5 sometimes closes the object with a stray
  // `,"` (`..."rationale":"...","}`), and a rationale can hold an unescaped quote.
  const v = text.match(/"verdict"\s*:\s*"(correct|partial|incorrect)"/);
  if (v) {
    const verdict = v[1] as RoutingJudgeVerdict['verdict'];
    return {
      verdict,
      score: VERDICT_SCORE[verdict],
      rationale: (text.match(/"rationale"\s*:\s*"([\s\S]*)/)?.[1] ?? '').slice(0, 300),
      usage,
    };
  }
  return {
    verdict: 'incorrect',
    score: 0,
    rationale: `Could not parse judge output: ${text.slice(0, 120)}`,
    usage,
  };
}
