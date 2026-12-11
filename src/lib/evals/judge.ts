import type Anthropic from '@anthropic-ai/sdk';
import { DEFAULT_TOLERANCE, type EvalTrace, type GradableCase } from './types';
import { describeWidgetWrites, extractWidgetWrites } from './widgets';
import { buildAnthropicClient, getLlmProviderConfig, resolveModelId, thinkingOffFor } from '@/lib/agent/provider-config';

// Routes through the org's provider so the grader runs on Bedrock when the org
// does. resolveModelId fixes a dated/bare model id for Bedrock.
// Built per call so the pure parser stays importable (and unit-testable) without API credentials.

/** Whose LLM grades, and on which model: omitted, the org's `llm.judgeModel`. */
export interface JudgeTarget {
  orgId: string;
  model?: string;
}

export interface JudgeVerdict {
  score: number; // 0..1
  rationale: string;
  /** Tokens this judge call cost — grading overhead, not agent-under-test cost. */
  usage: { input: number; output: number };
}

/**
 * Score the agent's final answer with a cheap independent model. When a
 * ground-truth value is known it is injected so the judge checks the reported
 * number against it (within tolerance) instead of us regex-parsing free text.
 * `signal` aborts the provider request (the SDK rejects with APIUserAbortError,
 * which never fails over to another model).
 */
export async function gradeWithJudge(
  target: JudgeTarget,
  evalCase: GradableCase,
  trace: EvalTrace,
  groundTruth: number | null,
  signal?: AbortSignal,
): Promise<JudgeVerdict> {
  const prompt = buildJudgePrompt(evalCase, trace, groundTruth);

  const llm = await getLlmProviderConfig(target.orgId);
  const model = target.model ?? llm.judgeModel;
  const client = await buildAnthropicClient(llm, {}, model);
  const graderModel = resolveModelId(model, llm);
  const body: Anthropic.MessageCreateParamsNonStreaming = {
    model: graderModel,
    max_tokens: 1500, // a verbose judge cut off mid-JSON was scored 0 (Haiku 5.5 rationales run long)
    ...thinkingOffFor(graderModel),
    messages: [{ role: 'user', content: prompt }],
  };
  const response = await (signal ? client.messages.create(body, { signal }) : client.messages.create(body));

  const text = response.content
    .filter((b): b is Anthropic.TextBlock => b.type === 'text')
    .map((b) => b.text)
    .join('');

  const usage = { input: response.usage.input_tokens, output: response.usage.output_tokens };
  return parseVerdict(text, usage);
}

/**
 * The judge's prompt. A case with expectKpis has its figures graded
 * deterministically (kpi.ts), so the judge is told to leave them alone:
 * left to it, the same correct figure scored anywhere from 0.50 to 0.72.
 */
export function buildJudgePrompt(evalCase: GradableCase, trace: EvalTrace, groundTruth: number | null): string {
  const tolerance = evalCase.referenceSql?.tolerance ?? DEFAULT_TOLERANCE;

  const kpis = evalCase.expectKpis ?? [];
  const groundTruthBlock =
    kpis.length > 0
      ? `The figures (${kpis.map((k) => k.name).join(', ')}) are checked separately and exactly against a reference query. Do NOT score whether they are right or how they were computed; grade only the rubric's points about how the answer presents them.`
      : groundTruth !== null
        ? `A trusted reference query computed the correct value to be: ${groundTruth}.
The answer should report this value within a relative tolerance of ${tolerance * 100}%.
Treat reasonable rounding/formatting (e.g. "$4.2M" for 4203117) as correct.`
        : 'No numeric ground truth is available; judge on correctness and completeness of the reasoning.';

  const rubric =
    evalCase.judgeRubric ??
    'Score how well the answer addresses the question with correct, specific, well-supported analysis.';

  // A dashboard run's output is the widgets it saved; show them to the judge
  // alongside the closing message so it grades what the user will see.
  const widgets = extractWidgetWrites(trace);
  const widgetBlock =
    widgets.length > 0
      ? `\n\nDASHBOARD WIDGETS THE AGENT SAVED (the stored query re-runs on every refresh):\n${describeWidgetWrites(widgets)}`
      : '';

  // Chat cases mirrored into the dashboard builder (evals/harness/modes.ts) keep
  // their chat rubric; tell the judge where a dashboard run's answer lives.
  const modeNote =
    evalCase.mode === 'dashboard'
      ? `\n\nMODE: this question was put to the dashboard builder, not the chat analyst. Its answer is the widgets it saved (shown below) together with its reply. Building a correct widget counts as answering; a rubric's "answer" or "chart" may be a widget. The reply is expected to be brief.${
          // KPI figures are graded deterministically; asking the judge to check them contradicts the GROUND TRUTH block.
          kpis.length > 0 ? '' : " A numeric ground truth must still be stated in the reply or visible in a widget's config."
        }`
      : '';

  return `You are grading an AI data analyst's answer. Be strict and objective.

QUESTION:
${evalCase.prompt}

RUBRIC:
${rubric}${modeNote}

GROUND TRUTH:
${groundTruthBlock}

AGENT'S FINAL ANSWER:
${trace.finalText || '(the agent produced no final text)'}${widgetBlock}

Respond with ONLY a JSON object, no prose, in exactly this form:
{"score": <number 0 to 1>, "rationale": "<one or two sentences>"}`;
}

export function parseVerdict(text: string, usage: { input: number; output: number }): JudgeVerdict {
  try {
    const match = text.match(/\{[\s\S]*\}/);
    if (match) {
      const parsed = JSON.parse(match[0]) as { score?: number; rationale?: string };
      const score = Math.max(0, Math.min(1, Number(parsed.score ?? 0)));
      return { score, rationale: parsed.rationale ?? '', usage };
    }
  } catch {
    // fall through to the field extraction below
  }
  // Invalid JSON still carries a usable score: Haiku 5.5 sometimes closes the object with a stray
  // `,"` (`..."rationale":"...","}`), and a rationale can hold an unescaped quote.
  const s = text.match(/"score"\s*:\s*(\d+(?:\.\d+)?)/);
  if (s) {
    return {
      score: Math.max(0, Math.min(1, Number(s[1]))),
      rationale: (text.match(/"rationale"\s*:\s*"([\s\S]*)/)?.[1] ?? '').slice(0, 300),
      usage,
    };
  }
  return { score: 0, rationale: `Could not parse judge output: ${text.slice(0, 120)}`, usage };
}
