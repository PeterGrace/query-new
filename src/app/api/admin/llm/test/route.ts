import { NextResponse } from 'next/server';
import { z } from 'zod';
import { testLlmConnection } from '@/lib/agent/test-llm-connection';
import { requireAdmin } from '@/lib/auth/require-admin';
import { crossProviderKeyRefusal, LlmFormSchema, llmEndpointSections, offHostKeyRefusal, storedLlmSection } from '@/lib/org-config/llm-form';
import { getLatestOrgConfigVersion } from '@/lib/org-config/store';

// POST: "Test" on the submitted, unsaved LLM settings. Each test is a paid
// request with an org key to an admin-chosen endpoint, so it is admin-only and
// limited per admin: one at a time, and TESTS_PER_WINDOW per WINDOW_MS. Per
// process, which is enough to stop a stuck button or a script from hammering
// the provider. Off api.anthropic.com, api.openai.com, openrouter.ai and Bedrock, it only sends the key to
// the base URL the stored config already sends it to (see offHostKeyRefusal),
// and every test is logged.

const BodySchema = z.strictObject({ llm: LlmFormSchema });

const TESTS_PER_WINDOW = 6;
const WINDOW_MS = 60_000;

declare global {
  var _llmTestLimits: { running: Set<string>; recent: Map<string, number[]> } | undefined;
}

function limits() {
  globalThis._llmTestLimits ??= { running: new Set(), recent: new Map() };
  return globalThis._llmTestLimits;
}

/** Reserves a test for `email`, or says why not. */
function admit(email: string): string | null {
  const { running, recent } = limits();
  if (running.has(email)) return 'A test is already running. Wait for it to finish.';
  const now = Date.now();
  const inWindow = (recent.get(email) ?? []).filter((t) => now - t < WINDOW_MS);
  if (inWindow.length >= TESTS_PER_WINDOW) {
    recent.set(email, inWindow);
    return `Too many tests (${TESTS_PER_WINDOW} a minute). Wait a minute and try again.`;
  }
  running.add(email);
  recent.set(email, [...inWindow, now]);
  return null;
}

export async function POST(request: Request) {
  const admin = await requireAdmin();
  if (admin instanceof NextResponse) return admin;
  const orgId = admin.orgId;
  const { email } = admin;

  let raw: unknown;
  try {
    raw = await request.json();
  } catch {
    return NextResponse.json({ error: 'Body must be JSON' }, { status: 400 });
  }
  const body = BodySchema.safeParse(raw);
  if (!body.success) {
    return NextResponse.json(
      // Path and message only: zod's issue objects can carry the input, which may be a pasted key.
      { error: 'Invalid LLM settings', issues: body.error.issues.map((i) => ({ path: i.path.join('.'), message: i.message })) },
      { status: 400 },
    );
  }

  const llm = body.data.llm;
  // Every provider of the section: Test sends a request to each.
  for (const { at, section, stored } of llmEndpointSections(llm, storedLlmSection(await getLatestOrgConfigVersion(orgId)))) {
    const offHost = offHostKeyRefusal(section, stored);
    if (offHost) {
      // The host alone: a base URL may carry credentials in its userinfo.
      const host = section.baseUrl && URL.canParse(section.baseUrl) ? new URL(section.baseUrl).hostname : '(default base URL)';
      console.warn(`[llm-test] refused for profile ${admin.profileId}: ${host} with ${section.apiKeyRef}`);
      return NextResponse.json({ error: 'Invalid LLM settings', issues: [{ path: `llm.${at}baseUrl`, message: offHost }] }, { status: 400 });
    }
    const crossKey = crossProviderKeyRefusal(section);
    if (crossKey) {
      return NextResponse.json({ error: 'Invalid LLM settings', issues: [{ path: `llm.${at}apiKeyRef`, message: crossKey }] }, { status: 400 });
    }
  }

  const refused = admit(email);
  if (refused) return NextResponse.json({ error: refused }, { status: 429 });
  try {
    const result = await testLlmConnection(orgId, llm);
    console.log(`[llm-test] profile ${admin.profileId}: ${result.outcome} from ${result.endpoint} (${result.model}, key ${llm.apiKeyRef ?? 'deployment default'})`);
    return NextResponse.json(result);
  } finally {
    limits().running.delete(email);
  }
}
