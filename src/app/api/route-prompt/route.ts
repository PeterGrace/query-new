import { NextRequest, NextResponse } from 'next/server';
import { getAuthenticatedUser } from '@/lib/db/helpers';
import { recordClaudeCall } from '@/lib/db/usage-recorder';
import { resolveOrgId } from '@/lib/orgs/context';
import { checkOrgRunLimits } from '@/lib/agent/org-run-limits';
import {
  CLASSIFIER_INPUT_CHARS,
  classifyPrompt,
} from '@/lib/agent/route-classifier';

/**
 * Prompt routing: chat run vs dashboard-builder run.
 *
 * The classification itself lives in `@/lib/agent/route-classifier` so the eval
 * suite drives the same prompt, schema and parser that ship here — an eval that
 * re-implements the call measures a different system. This handler owns what is
 * genuinely its own: auth, usage attribution, and collapsing a classifier
 * failure into a safe default. Every failure routes to chat, which is the
 * conservative choice: a wrongly-opened dashboard run is more disruptive than a
 * chat run. Note that this makes a failure externally indistinguishable from a
 * real "chat" verdict, which is why `classifyPrompt` reports the two separately
 * and the eval reads that distinction rather than the HTTP body.
 */
export async function POST(request: NextRequest) {
  const user = await getAuthenticatedUser();
  if (!user) {
    return NextResponse.json({ error: 'Unauthorized' }, { status: 401 });
  }

  try {
    const body = await request.json();
    const { prompt } = body as { prompt: string };

    if (!prompt || typeof prompt !== 'string' || !prompt.trim()) {
      return NextResponse.json({
        mode: 'chat',
        debug: { reason: 'empty prompt — skipped classifier', model: null, latencyMs: 0, usage: null, stopReason: null, truncated: false },
      });
    }

    console.log('[route-prompt] input:', JSON.stringify(prompt.slice(0, CLASSIFIER_INPUT_CHARS)));

    const orgId = await resolveOrgId(user);
    const refusal = await checkOrgRunLimits(orgId, ['dailyLlmTokens', 'monthlyLlmTokens']);
    if (refusal) {
      return NextResponse.json({
        mode: 'chat',
        debug: { reason: `budget — skipped classifier: ${refusal.message}`, model: null, latencyMs: 0, usage: null, stopReason: null, truncated: false },
      });
    }
    const result = await classifyPrompt(prompt, { orgId });
    console.log('[route-prompt] model:', result.requestedModel);

    // Attribute the classifier call to the user (no run yet — this runs before
    // a chat run is created). Folds into the user's total spend on the
    // dashboard via the claude_calls table. A request_error carries no usage.
    if (result.usage) {
      void recordClaudeCall({
        userId: user.id,
        runId: null,
        orgId,
        source: 'route_prompt',
        model: result.model || result.requestedModel,
        usage: result.usage,
      });
    }

    const baseDebug = {
      model: result.model ?? null,
      latencyMs: result.latencyMs,
      usage: result.usage ?? null,
      stopReason: result.stopReason ?? null,
      truncated: result.stopReason === 'max_tokens',
    };

    if (!result.ok) {
      console.warn(`[route-prompt] classifier failed (${result.failure}):`, result.detail);
      return NextResponse.json({
        mode: 'chat',
        debug: { ...baseDebug, reason: 'classifier unavailable — defaulted to chat' },
      });
    }

    console.log('[route-prompt] mode:', result.mode, 'reason:', JSON.stringify(result.reason));
    console.log('[route-prompt] usage:', JSON.stringify(result.usage));
    console.log('[route-prompt] latencyMs:', result.latencyMs);

    if (result.mode === 'dashboard') {
      return NextResponse.json({
        mode: 'dashboard',
        title: result.title,
        debug: { ...baseDebug, reason: result.reason },
      });
    }

    return NextResponse.json({
      mode: 'chat',
      debug: { ...baseDebug, reason: result.reason },
    });
  } catch (err) {
    console.error('[route-prompt] error:', (err as Error)?.constructor?.name, (err as Error)?.message);
    return NextResponse.json({
      mode: 'chat',
      debug: { reason: 'classifier unavailable — defaulted to chat', model: null, latencyMs: null, usage: null, stopReason: null, truncated: false },
    });
  }
}
