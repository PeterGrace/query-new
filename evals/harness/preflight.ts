import type { LlmProviderConfig } from '@/lib/agent/provider-config';
import { buildAnthropicClient, catalogEntryFor, resolveModelId, thinkingOffFor } from '@/lib/agent/provider-config';
import { classifierModel } from '@/lib/agent/route-classifier';
import { ANSWER_JUDGE_MODEL, JUDGE_MODEL, answerCheckEnabled } from '../config';

/** One model the suite will call, under every role that uses it. */
export interface PreflightModel {
  roles: string[];
  /** First-party id, as configured. */
  model: string;
  /** The id sent to the provider (resolveModelId). */
  served: string;
}

/**
 * The models a run calls on (nearly) every case: the org's three LLM roles
 * (the agent, its helpers such as memory extraction, its judge) and the
 * harness's own graders. One entry per request shape (served id, project,
 * thinking), so a shared model is asked once per way the run sends it: a
 * substituted id (sonnet-4-6 served as opus-4-8 on Bedrock) keeps its own project.
 */
export function modelsToCheck(
  llm: LlmProviderConfig,
  answerCheck = answerCheckEnabled(),
  graders = { judge: JUDGE_MODEL, answerJudge: ANSWER_JUDGE_MODEL },
): PreflightModel[] {
  const roles: [string, string][] = [
    ['llm.defaultModel', llm.defaultModel],
    ['llm.fastModel', llm.fastModel],
    // The classifier sends CLASSIFIER_MODEL instead of fastModel when it is set.
    ...(process.env.CLASSIFIER_MODEL ? ([['CLASSIFIER_MODEL', classifierModel(llm)]] as [string, string][]) : []),
    ['llm.judgeModel', llm.judgeModel],
    ['JUDGE_MODEL', graders.judge],
    ...(answerCheck ? ([['ANSWER_JUDGE_MODEL', graders.answerJudge]] as [string, string][]) : []),
  ];
  const byRequest = new Map<string, PreflightModel>();
  for (const [role, model] of roles) {
    const served = resolveModelId(model, llm);
    const key = JSON.stringify([served, catalogEntryFor(model, llm)?.workspaceId, thinkingOffFor(model)]);
    const entry = byRequest.get(key);
    if (entry) entry.roles.push(role);
    else byRequest.set(key, { roles: [role], model, served });
  }
  return [...byRequest.values()];
}

/**
 * A request the provider refused for good: a wrong model id (404), a bad key
 * (401/403), a malformed request (400), or a model that needs a project it
 * lacks (thrown before sending, no status). Overload, rate limits, request and
 * lock timeouts (408/409, which the SDK retries too) and dropped connections are
 * left to the per-case transport retries (retry.ts).
 */
function isFatal(err: unknown): boolean {
  const status = (err as { status?: unknown }).status;
  if (typeof status === 'number') return status >= 400 && status < 500 && ![408, 409, 429].includes(status);
  return !(err instanceof Error && /connection|timed? ?out|ECONNRESET|ENOTFOUND|terminated/i.test(err.name + err.message));
}

/**
 * Ask each model for a one-word reply before any case runs, through the same
 * provider config and client the run uses. A model that can't answer turns
 * every case that touches it into a 0 (a fastModel 404 silently broke the
 * classifier and memory extraction on 2026-11-05), so this throws, naming the
 * role, the model and the provider, instead of letting the suite run.
 */
export async function preflightModels(llm: LlmProviderConfig, models = modelsToCheck(llm)): Promise<void> {
  const failures: string[] = [];
  await Promise.all(
    models.map(async (m) => {
      try {
        const client = await buildAnthropicClient(llm, { timeout: 60_000 }, m.model);
        await client.messages.create({
          model: m.served,
          // Room for a short reply on models that think by default (Opus 5.5 rejects thinking: disabled).
          max_tokens: 64,
          ...thinkingOffFor(m.model),
          messages: [{ role: 'user', content: 'Reply with OK.' }],
        });
      } catch (err) {
        const line = `${m.roles.join(', ')}: ${m.model} (sent as ${m.served}): ${(err as Error).message}`;
        if (isFatal(err)) failures.push(line);
        else console.warn(`[eval] model preflight could not reach ${line} (continuing; cases retry transport errors)`);
      }
    }),
  );
  if (failures.length > 0) {
    throw new Error(
      `Model preflight failed on ${llm.provider} (${llm.baseURL ?? 'SDK default'}, from ${llm.source}):\n  ${failures.join('\n  ')}`,
    );
  }
  console.log(`[eval] Model preflight: ${models.map((m) => m.served).join(', ')} answered`);
}
