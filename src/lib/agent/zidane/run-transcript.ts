import type { SessionTurn, StreamOptions } from 'zidane';

/**
 * What a run sent the model and the conversation it produced, for the eval
 * harness's trajectories (evals/harness/trajectory.ts). Only built when the
 * caller sets `RunContext.onTranscript`; production runs never do.
 */
export interface RunTranscript {
  /** Model id the provider was called with (after Bedrock's prefix). */
  model: string | null;
  /** The model the run asked for, before resolveModelId. */
  requestedModel: string;
  /** `llm.provider` of the run: anthropic, bedrock, bolt, openai or openrouter. */
  provider: string;
  /** System prompt of the run's last model request, as sent. */
  system: string | null;
  /** Tool specs of the run's last model request, in the provider's format. */
  tools: unknown[];
  /** The main agent's conversation: prompt, assistant turns with tool calls, tool results. */
  turns: SessionTurn[];
  /**
   * Sub-agents' assistant turns, per spawn. Their turns stay out of the session
   * (SUBAGENT_SPAWN_OPTIONS.persist), so only what the child said and called is
   * here; the results of those calls are in the run's tool events.
   */
  subagents: { childId: string; depth: number; turns: SessionTurn[] }[];
}

export interface TranscriptRecorder {
  /** From `turn:before`: keep the latest request's system prompt, tools and model. */
  request(options: Pick<StreamOptions, 'model' | 'system' | 'tools'>): void;
  /** From `child:turn:after`. */
  childTurn(childId: string, depth: number, turn: SessionTurn): void;
  /** A detached copy, so later changes to the session don't reach it. */
  finish(run: { turns: readonly SessionTurn[]; requestedModel: string; provider: string }): RunTranscript;
}

/** The recorder as run.ts wires it: fed by the hooks, handed to the caller once the loop ends. */
export interface TranscriptCapture extends Pick<TranscriptRecorder, 'request' | 'childTurn'> {
  /** Give the caller the finished transcript. Never throws: a failing callback is logged and the run goes on. */
  handOver(run: Parameters<TranscriptRecorder['finish']>[0]): void;
}

/** A capture for a run whose caller set `onTranscript` (the eval harness), else null: production runs record nothing. */
export function captureTranscript(onTranscript: ((transcript: RunTranscript) => void) | undefined, runId: string): TranscriptCapture | null {
  if (!onTranscript) return null;
  const recorder = createTranscriptRecorder();
  return {
    request: recorder.request,
    childTurn: recorder.childTurn,
    handOver(run) {
      try {
        onTranscript(recorder.finish(run));
      } catch (err) {
        console.error(`[zidane-run] Failed to hand over the transcript for run ${runId}:`, err);
      }
    },
  };
}

export function createTranscriptRecorder(): TranscriptRecorder {
  let last: Pick<StreamOptions, 'model' | 'system' | 'tools'> | null = null;
  const children = new Map<string, { depth: number; turns: SessionTurn[] }>();
  return {
    request(options) {
      last = { model: options.model, system: options.system, tools: options.tools };
    },
    childTurn(childId, depth, turn) {
      const child = children.get(childId) ?? { depth, turns: [] };
      child.turns.push(turn);
      children.set(childId, child);
    },
    finish({ turns, requestedModel, provider }) {
      const transcript: RunTranscript = {
        model: last?.model ?? null,
        requestedModel,
        provider,
        system: last?.system ?? null,
        tools: last?.tools ?? [],
        turns: [...turns],
        subagents: [...children].map(([childId, c]) => ({ childId, depth: c.depth, turns: c.turns })),
      };
      return JSON.parse(JSON.stringify(transcript)) as RunTranscript;
    },
  };
}
