/**
 * Model catalog types and the built-in catalog. Shared by the server (run
 * plumbing, provider headers, request validation) and the browser (the model
 * picker imports {@link ModelOption}), so this module must stay free of
 * server-only imports — no `@anthropic-ai/sdk`, no `fs`, no `process.env`
 * reads. The catalog a run actually uses is resolved per call in
 * `provider-config.ts` (`LlmProviderConfig.models`): the org config's
 * `llm.models`, else these built-ins.
 */

/** A model as the picker shows it. */
export interface ModelOption {
  id: string;
  label: string;
  description?: string;
}

/**
 * The catalog while no org config sets `llm`: today's models. The default is
 * open to everyone; the rest are admin-only (see provider-config.ts).
 */
export const BUILTIN_MODELS: readonly ModelOption[] = [
  { id: 'claude-opus-5-5', label: 'Opus 5.5', description: 'Default. Fast, strong on agentic analysis.' },
  { id: 'claude-fable-5', label: 'Fable 5', description: 'Most capable, slower and ~2x the cost.' },
];

/** Every run uses this unless the user picks another (`llm.defaultModel`). */
export const BUILTIN_DEFAULT_MODEL = 'claude-opus-5-5';

/** Lightweight helper calls: classifier, memory, research, Slack summaries (`llm.fastModel`). */
export const BUILTIN_FAST_MODEL = 'claude-haiku-4-5';

/** Grading calls: the time-saved judge, scheduled-report summaries with instructions (`llm.judgeModel`). */
export const BUILTIN_JUDGE_MODEL = 'claude-sonnet-4-6';

/**
 * Bolt's fast and judge model while `llm.fastModel` / `llm.judgeModel` are unset:
 * Bolt takes a tier alias (standard, max or forge), never a model id like the above.
 */
export const BOLT_HELPER_MODEL = 'standard';

/**
 * Recover the model a queued message was sent with from its `messages.metadata`
 * row, so a run that waited behind another executes on the model the sender
 * picked rather than silently falling back to the default. Only checks the
 * type: the run checks it against its catalog, so a stale or hand-edited row
 * can't put an arbitrary string on the wire.
 */
export function modelFromMetadata(metadata: unknown): string | undefined {
  if (!metadata || typeof metadata !== 'object') return undefined;
  const value = (metadata as { model?: unknown }).model;
  return typeof value === 'string' && value !== '' ? value : undefined;
}
