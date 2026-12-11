import { z } from 'zod';

// ===========================================================================
// ask_user — the agent's structured way to stop and ask before building.
//
// Shared by the server (tool schema, run suspension, the text saved in the
// message) and the client (the clickable question card, the answer message).
// Kept free of server imports so both sides can load it.
//
// The tool ends the run (see AskUserSuspend in zidane/run.ts): the questions
// are saved on the assistant message as metadata.pending_questions, and the
// user's clicked answers come back as an ordinary next message.
// ===========================================================================

export const ASK_USER_TOOL_NAME = 'ask_user';

/**
 * Separates the agent's own words from the plain-text copy of its questions in
 * the saved message. The copy is what the next run's history (and any surface
 * without the card — Slack, MCP, the copy button) reads; the chat UI cuts the
 * message at this marker and shows the card instead.
 */
export const ASK_USER_MARKER = '<!-- ask_user -->';

const optionSchema = z.object({
  label: z.string().trim().min(1).max(80),
  description: z.string().trim().max(240).optional(),
  recommended: z.boolean().optional(),
});

const questionSchema = z
  .object({
    id: z.string().trim().min(1).max(40),
    question: z.string().trim().min(1).max(300),
    header: z.string().trim().max(24).optional(),
    multi_select: z.boolean().optional(),
    options: z.array(optionSchema).min(2).max(5),
    allow_other: z.boolean().optional(),
  })
  .refine((q) => q.options.filter((o) => o.recommended).length <= 1, {
    message: 'At most one option per question may be recommended.',
  });

export const askUserSchema = z
  .object({
    kind: z.enum(['clarify', 'confirm_plan']),
    plan: z
      .object({
        summary: z.string().trim().min(1).max(600),
        steps: z.array(z.string().trim().min(1).max(200)).max(8).optional(),
      })
      .optional(),
    assumptions: z.array(z.string().trim().min(1).max(200)).max(8).optional(),
    questions: z.array(questionSchema).max(4).default([]),
  })
  .refine((v) => v.kind !== 'clarify' || v.questions.length > 0, {
    message: 'A clarify call needs at least one question.',
  })
  .refine((v) => v.kind !== 'confirm_plan' || Boolean(v.plan?.summary), {
    message: 'A confirm_plan call needs plan.summary.',
  })
  .refine((v) => new Set(v.questions.map((q) => q.id)).size === v.questions.length, {
    message: 'Question ids must be unique.',
  });

export type AskUserInput = z.infer<typeof askUserSchema>;
export type AskUserQuestion = AskUserInput['questions'][number];

/** What the assistant message carries (metadata.pending_questions). */
export interface PendingQuestions extends AskUserInput {
  /** The tool call that asked, so a card's local state is keyed per ask. */
  id: string;
  /** When the agent asked (server clock, ISO). The auto-accept countdown runs from here. */
  asked_at?: string;
  /** The auto-accept window the server applied to this ask (see resolveAutoAcceptMs); absent on older replies. */
  auto_accept_ms?: number;
}

/** Unanswered recommended answers are accepted this long after the agent asked. */
export const AUTO_ACCEPT_MS = 60_000;

/**
 * The auto-accept window for a new ask: ASK_USER_AUTO_ACCEPT_MS when it is a
 * positive number, else AUTO_ACCEPT_MS. Server-side only (the browser can't read
 * it); the result is stamped on the ask as auto_accept_ms.
 */
export function resolveAutoAcceptMs(env: string | undefined = process.env.ASK_USER_AUTO_ACCEPT_MS): number {
  const ms = Number(env);
  return env && Number.isFinite(ms) && ms > 0 ? ms : AUTO_ACCEPT_MS;
}

/** The window that applies to this ask: what the server stamped, else the default. */
export function autoAcceptMs(q: Pick<PendingQuestions, 'auto_accept_ms'> | AskUserInput): number {
  return 'auto_accept_ms' in q && q.auto_accept_ms ? q.auto_accept_ms : AUTO_ACCEPT_MS;
}

/**
 * Milliseconds left before auto-accept, or null when it doesn't apply: no
 * timestamp (an older reply), or it already ran out before this card was shown
 * (the user came back to it later — don't answer for them on sight).
 */
export function autoAcceptRemainingMs(q: PendingQuestions, now: number): number | null {
  if (!q.asked_at) return null;
  const asked = Date.parse(q.asked_at);
  if (Number.isNaN(asked)) return null;
  const window = autoAcceptMs(q);
  const remaining = asked + window - now;
  return remaining > 0 ? Math.min(remaining, window) : null;
}

export function parseAskUserInput(
  input: unknown,
): { ok: true; value: AskUserInput } | { ok: false; error: string } {
  const parsed = askUserSchema.safeParse(input);
  if (parsed.success) return { ok: true, value: parsed.data };
  const issues = parsed.error.issues.map((i) => (i.path.length ? `${i.path.join('.')}: ${i.message}` : i.message));
  return { ok: false, error: `Invalid ask_user input — ${issues.join('; ')}` };
}

/**
 * The plain-text form of the questions, saved after ASK_USER_MARKER. Written
 * for the model as much as for people: it is what the next run reads back as
 * "what I asked".
 */
export function renderQuestionsText(q: AskUserInput): string {
  const lines: string[] = [];
  if (q.kind === 'confirm_plan' && q.plan) {
    lines.push(`**Proposed plan:** ${q.plan.summary}`);
    for (const step of q.plan.steps ?? []) lines.push(`- ${step}`);
    lines.push('');
  }
  if (q.assumptions?.length) {
    lines.push('**Assumptions:**');
    for (const a of q.assumptions) lines.push(`- ${a}`);
    lines.push('');
  }
  q.questions.forEach((question, i) => {
    const mode = question.multi_select ? ' (choose any)' : '';
    lines.push(`**${i + 1}. ${question.question}**${mode}`);
    for (const o of question.options) {
      const rec = o.recommended ? ' (recommended)' : '';
      const desc = o.description ? ` — ${o.description}` : '';
      lines.push(`- ${o.label}${rec}${desc}`);
    }
    lines.push('');
  });
  if (q.kind === 'confirm_plan') lines.push('Shall I build this?');
  return lines.join('\n').trim();
}

/** The saved message content: the agent's intro, then the marked question copy. */
export function composeAskUserContent(intro: string | null | undefined, q: AskUserInput): string {
  const lead = intro?.trim() || (q.kind === 'confirm_plan'
    ? 'Before I build anything, here is what I understood. Please confirm or adjust.'
    : 'A few quick questions so I answer the right thing:');
  return `${lead}\n\n${ASK_USER_MARKER}\n${renderQuestionsText(q)}`;
}

/** The part of a message to render as markdown when the card shows the questions. */
export function stripAskUserCopy(content: string): string {
  const at = content.indexOf(ASK_USER_MARKER);
  return at === -1 ? content : content.slice(0, at).trimEnd();
}

// === Answers ===

export interface QuestionAnswer {
  /** Chosen option labels, in option order. */
  selected: string[];
  /** Typed text from "Other…", when used. */
  other?: string;
}

export interface AskUserAnswers {
  answers: Record<string, QuestionAnswer>;
  /** confirm_plan: assumptions the user flagged as wrong, with their correction. */
  corrections?: Record<number, string>;
  /** confirm_plan: true = build it; false = the user wants changes (see note). */
  approved?: boolean;
  /** Free text the user added (Adjust…). */
  note?: string;
  /** Sent by the countdown, not a click. */
  autoAccepted?: boolean;
}

export function isQuestionAnswered(a: QuestionAnswer | undefined): boolean {
  return Boolean(a && (a.selected.length > 0 || a.other?.trim()));
}

/** The answer message the card sends: readable in the chat, unambiguous for the model. */
export function formatAnswersMessage(q: PendingQuestions | AskUserInput, a: AskUserAnswers): string {
  const lines: string[] = [];
  if (q.questions.length) {
    lines.push('Answers to your questions:');
    for (const question of q.questions) {
      const ans = a.answers[question.id];
      const parts = [...(ans?.selected ?? [])];
      if (ans?.other?.trim()) parts.push(ans.other.trim());
      lines.push(`- ${question.question} → ${parts.length ? parts.join(', ') : '(no preference — use your recommendation)'}`);
    }
  }
  const corrections = Object.entries(a.corrections ?? {}).filter(([, text]) => text.trim());
  if (corrections.length && q.assumptions?.length) {
    if (lines.length) lines.push('');
    lines.push('Corrections to your assumptions:');
    for (const [idx, text] of corrections) {
      const original = q.assumptions[Number(idx)];
      if (original) lines.push(`- "${original}" is wrong → ${text.trim()}`);
    }
  }
  if (a.note?.trim()) {
    if (lines.length) lines.push('');
    lines.push(a.note.trim());
  }
  if (a.autoAccepted) {
    if (lines.length) lines.push('');
    lines.push(`(No response within ${autoAcceptMs(q) / 1000} seconds — your recommended answers were accepted.)`);
  }
  if (q.kind === 'confirm_plan') {
    if (lines.length) lines.push('');
    lines.push(
      a.approved && !corrections.length && !a.note?.trim()
        ? 'Plan approved — go ahead and build it.'
        : a.approved
          ? 'Go ahead and build it with these changes.'
          : 'Revise the plan with these changes and confirm with me again before building.',
    );
  }
  return lines.join('\n');
}

/** Pre-selection for a fresh card: each question's recommended option. */
export function defaultAnswers(q: AskUserInput): Record<string, QuestionAnswer> {
  const answers: Record<string, QuestionAnswer> = {};
  for (const question of q.questions) {
    const rec = question.options.find((o) => o.recommended);
    answers[question.id] = { selected: rec ? [rec.label] : [] };
  }
  return answers;
}

// === Tool definition (Anthropic tool shape, like the other tool modules) ===

export const askUserTool = {
  name: ASK_USER_TOOL_NAME,
  description: `Stop and ask the user before doing work that depends on something you would otherwise have to assume. The user answers by clicking options in the chat — they should rarely need to type.

Calling this ENDS your turn: the run stops and the user's answers arrive as their next message. So call it alone (never alongside other tools), only after the read-only discovery you need to ask well, and write at most one or two short sentences of text before it — the questions themselves go in this tool, not in your text.

kind:
- "clarify": the request is vague or a choice would materially change the result. 1-4 focused questions.
- "confirm_plan": you are about to build (a widget, dashboard, workflow or app). Give plan.summary (+ optional steps) and every assumption you are making; fold any open questions into the same call.

Questions: each has 2-5 concrete options drawn from what you actually found (real metric and table names, real date ranges, real segments) — not generic placeholders. Mark exactly one option per question as recommended (unless the system prompt says otherwise for a specific ask): if the user doesn't respond within 60 seconds, the recommended answers (and, for confirm_plan, the plan) are accepted automatically — so it must be the safest sensible default, never a placeholder. Use multi_select when several can apply. Keep allow_other on (default) unless the options are exhaustive. Never ask something you could look up, or that a documented rule already settles.`,
  input_schema: {
    type: 'object' as const,
    properties: {
      kind: { type: 'string', enum: ['clarify', 'confirm_plan'] },
      plan: {
        type: 'object',
        description: 'confirm_plan only: what you will build, in plain language.',
        properties: {
          summary: { type: 'string', description: 'One or two sentences.' },
          steps: { type: 'array', items: { type: 'string' }, description: 'Up to 8 short steps (e.g. the widgets or screens).' },
        },
        required: ['summary'],
      },
      assumptions: {
        type: 'array',
        items: { type: 'string' },
        description: 'Up to 8 things you are assuming that the user did not state. Each one is shown so the user can flag it.',
      },
      questions: {
        type: 'array',
        description: 'Up to 4 questions. Required (at least one) for clarify.',
        items: {
          type: 'object',
          properties: {
            id: { type: 'string', description: 'Short stable key, e.g. "time_range".' },
            question: { type: 'string', description: 'The full question, ending with "?".' },
            header: { type: 'string', description: 'Very short label (≤ 12 chars), e.g. "Metric".' },
            multi_select: { type: 'boolean' },
            allow_other: { type: 'boolean', description: 'Offer a free-text "Other…" choice. Default true.' },
            options: {
              type: 'array',
              items: {
                type: 'object',
                properties: {
                  label: { type: 'string', description: '1-6 words.' },
                  description: { type: 'string', description: 'What it means or why you would pick it.' },
                  recommended: { type: 'boolean' },
                },
                required: ['label'],
              },
            },
          },
          required: ['id', 'question', 'options'],
        },
      },
    },
    required: ['kind'],
  },
};
