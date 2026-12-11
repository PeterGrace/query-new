import { db } from '@/lib/db';
import { messages } from '@/lib/db/schema';
import { eq, asc } from 'drizzle-orm';
import { recordClaudeCall } from '@/lib/db/usage-recorder';
import {
  computeHoursSaved,
  RUBRIC_VERSION,
  type AnswerQuality,
  type ComplexityTier,
} from './time-saved-rubric';
import type { MessageMetadata, ToolCall } from '@/types';
import { buildAnthropicClient, getLlmProviderConfig, resolveModelId, thinkingOffFor } from './provider-config';

// The judge runs on llm.judgeModel, resolved per call. Its default, Sonnet, is
// strong enough for the nuanced "good answer" / complexity calls and far
// cheaper than Opus for a job that runs once per settled conversation. Under
// Bedrock (no Sonnet) resolveModelId substitutes Opus 4.8.

// Cap the transcript we send so a long conversation can't blow up cost. The
// judge only needs to gauge complexity and outcome, not read every row of data.
const MAX_TRANSCRIPT_CHARS = 24_000;
const MAX_MSG_CHARS = 3_000;

const ANSWER_QUALITY: ReadonlySet<string> = new Set(['none', 'partial', 'good', 'excellent']);
const COMPLEXITY_TIER: ReadonlySet<string> = new Set(['trivial', 'standard', 'involved', 'complex']);

const JUDGE_PROMPT = `You are evaluating a conversation from a self-serve data-analytics assistant. Your job is to estimate how much *data-analyst time* this conversation saved the company — by classifying it, NOT by guessing hours. Hours are computed downstream from your classification.

You will receive a transcript: the user's questions, the assistant's answers, the SQL it ran (with row counts), and whether it produced charts or ran Python.

Return ONLY a JSON object (no markdown, no prose) with exactly these fields:

{
  "is_analytical": boolean,   // true only if this is genuine data/analytics work. false for chitchat, app testing, greetings, or sessions that never got off the ground.
  "answer_quality": "none" | "partial" | "good" | "excellent",  // did the USER end up with a usable answer to their question?
  "complexity_tier": "trivial" | "standard" | "involved" | "complex",
  "signals": {
    "num_queries": number,            // distinct SQL queries the assistant ran
    "num_data_sources": number,       // distinct tables / sources touched
    "sql_complexity": "none" | "simple" | "moderate" | "complex",  // most complex SQL seen (joins, CTEs, window fns, subqueries)
    "produced_charts": boolean,
    "used_python": boolean,
    "iterations": number              // how many times the analysis was refined/corrected
  },
  "rationale": string   // ONE sentence: what the work was and why it earned this tier/quality. This is the audit trail.
}

Complexity tiers (judge by the WORK done, not the length of chat):
- "trivial":  a single simple lookup or one straightforward query; an analyst would do it in minutes.
- "standard": a few queries, some joins/filters/aggregation, maybe one chart; routine analyst task.
- "involved": multiple data sources, iterative refinement, non-trivial transformations, or several charts.
- "complex":  deep analysis — statistical work / Python / modeling, many iterations, or a genuinely hard question.

Answer quality:
- "none":      no usable answer (failed, abandoned, errored out, or the assistant never delivered).
- "partial":   partially answered, or answered with caveats / unresolved gaps.
- "good":      the question was answered with a correct, usable result.
- "excellent": fully answered with clear, well-supported, decision-ready output.

Be CONSERVATIVE. When evidence is thin or ambiguous, round DOWN a tier and do not exceed "good". Only use "excellent" when the answer is clearly decision-ready. The metric should never over-count.`;

interface JudgeRaw {
  is_analytical: boolean;
  answer_quality: AnswerQuality;
  complexity_tier: ComplexityTier;
  signals: Record<string, unknown>;
  rationale: string;
}

export interface SessionEstimate {
  isAnalytical: boolean;
  answerQuality: AnswerQuality;
  complexityTier: ComplexityTier;
  hoursSaved: number;
  signals: Record<string, unknown>;
  rationale: string;
  judgeModel: string;
  rubricVersion: string;
}

/**
 * Render a session's messages into a compact transcript the judge can score.
 * Includes the salient bits of message metadata — the SQL the assistant ran,
 * how many rows came back, and whether charts/Python were produced — because
 * those are the strongest signals of how much analyst work was displaced.
 */
function buildTranscript(
  rows: { role: string; content: string; metadata: MessageMetadata | null }[],
): string {
  const parts: string[] = [];

  for (const row of rows) {
    const text = (row.content ?? '').trim();
    if (text) {
      parts.push(`${row.role.toUpperCase()}: ${text.slice(0, MAX_MSG_CHARS)}`);
    }

    const meta = row.metadata;
    if (!meta) continue;

    for (const call of meta.tool_calls ?? ([] as ToolCall[])) {
      const sql = (call.arguments?.sql ?? call.arguments?.query ?? '') as string;
      if (sql) {
        parts.push(`  [tool ${call.name}] SQL: ${String(sql).slice(0, 800)}`);
      } else {
        parts.push(`  [tool ${call.name}]`);
      }
    }
    if (meta.query_results) {
      const q = meta.query_results;
      parts.push(`  [query result] ${q.row_count} rows, columns: ${(q.columns ?? []).join(', ').slice(0, 300)}`);
    }
    if (meta.chart_config) {
      parts.push(`  [chart produced: ${meta.chart_config.type}]`);
    }
    if (meta.python_result) {
      parts.push(`  [python executed${meta.python_result.error ? ' — errored' : ''}]`);
    }
  }

  const joined = parts.join('\n');
  return joined.length > MAX_TRANSCRIPT_CHARS
    ? joined.slice(0, MAX_TRANSCRIPT_CHARS) + '\n…[transcript truncated]'
    : joined;
}

function coerceEstimate(raw: JudgeRaw, model: string): SessionEstimate {
  const answerQuality = (ANSWER_QUALITY.has(raw.answer_quality) ? raw.answer_quality : 'none') as AnswerQuality;
  const complexityTier = (COMPLEXITY_TIER.has(raw.complexity_tier) ? raw.complexity_tier : 'trivial') as ComplexityTier;
  const isAnalytical = raw.is_analytical === true;

  return {
    isAnalytical,
    answerQuality,
    complexityTier,
    hoursSaved: computeHoursSaved({ isAnalytical, answerQuality, complexityTier }),
    signals: (raw.signals && typeof raw.signals === 'object' ? raw.signals : {}) as Record<string, unknown>,
    rationale: String(raw.rationale ?? '').slice(0, 1000),
    judgeModel: model,
    rubricVersion: RUBRIC_VERSION,
  };
}

/**
 * Score a single session. Loads its messages, sends a compact transcript to the
 * judge, and returns the rubric judgment + computed hours. Returns null when the
 * session has no content to judge or the model output can't be parsed (the
 * caller skips it rather than storing a garbage estimate).
 *
 * Token spend is recorded against `attribution` so the judge's cost shows up in
 * the per-source breakdown (source: 'time_saved_judge').
 */
export async function judgeSession(
  sessionId: string,
  attribution: { userId?: string | null; orgId: string },
): Promise<SessionEstimate | null> {
  const rows = await db
    .select({ role: messages.role, content: messages.content, metadata: messages.metadata })
    .from(messages)
    .where(eq(messages.sessionId, sessionId))
    .orderBy(asc(messages.createdAt));

  if (rows.length === 0) return null;

  const transcript = buildTranscript(rows);
  if (!transcript.trim()) return null;

  const llm = await getLlmProviderConfig(attribution.orgId);
  const client = await buildAnthropicClient(llm, { timeout: 60_000, maxRetries: 1 }, llm.judgeModel);
  const model = resolveModelId(llm.judgeModel, llm);

  // Belt-and-suspenders hard ceiling: the SDK's own `timeout` has been observed
  // to not fire on a stalled socket, which can hang a batch indefinitely. Race
  // the request against a wall-clock timer so one bad session always frees up.
  const response = await Promise.race([
    // No `temperature`: under Bedrock the default judge resolves to Opus 4.8, which
    // *rejects* the sampling params (temperature/top_p/top_k) with a 400 — that
    // 400 is exactly what silently broke this job after the June 18 Bedrock
    // switch. It has no replacement on those models, and `temperature: 0` never
    // guaranteed determinism anyway; the rubric keeps the classification stable.
    client.messages.create({
      model,
      max_tokens: 800,
      // 800 tokens leave no room for Haiku 5's default thinking, should judgeModel be one.
      ...thinkingOffFor(model),
      system: JUDGE_PROMPT,
      messages: [{ role: 'user', content: `Evaluate this conversation:\n\n${transcript}` }],
    }),
    new Promise<never>((_, reject) =>
      setTimeout(() => reject(new Error('judge timed out after 90s')), 90_000).unref?.(),
    ),
  ]);

  void recordClaudeCall({
    userId: attribution?.userId ?? null,
    runId: null,
    orgId: attribution?.orgId,
    source: 'time_saved_judge',
    model: response.model || model,
    usage: response.usage,
  });

  const text = response.content.find((b) => b.type === 'text')?.text ?? '';
  let raw: JudgeRaw;
  try {
    const cleaned = text.replace(/^```json\s*/i, '').replace(/```\s*$/, '').trim();
    raw = JSON.parse(cleaned);
  } catch {
    console.warn(`[time-saved-judge] Unparseable judge output for session ${sessionId}:`, text.slice(0, 200));
    return null;
  }

  return coerceEstimate(raw, response.model || model);
}
