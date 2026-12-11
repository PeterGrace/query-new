import { NextResponse } from 'next/server';
import { getAuthenticatedUser } from '@/lib/db/helpers';
import { selectableModelsFor } from '@/lib/agent/model-access';
import { tryGetLlmProviderConfig } from '@/lib/agent/provider-config';
import { resolveOrgId } from '@/lib/orgs/context';

/**
 * Which models the caller may run, with their picker labels. Non-admins get
 * only the default plus any model not marked `adminOnly`, so the picker
 * renders nothing for them unless there is a choice, and admin-only models stay
 * need-to-know. Same source of truth as the `/api/chat` gate.
 */
export async function GET() {
  const user = await getAuthenticatedUser();
  if (!user) {
    return NextResponse.json({ error: 'Unauthorized' }, { status: 401 });
  }

  const orgId = await resolveOrgId(user);
  const llm = await tryGetLlmProviderConfig(orgId);
  return NextResponse.json({
    models: await selectableModelsFor(user, orgId, llm),
    default: llm?.defaultModel ?? null,
  });
}
