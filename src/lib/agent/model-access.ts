import { isAdmin } from '@/lib/admin';
import { isModelAvailable, type LlmProviderConfig } from './provider-config';
import type { ModelOption } from './models';

/**
 * Who is asking. Shaped to accept `getAuthenticatedUser()`'s return value
 * directly, whose impersonation branch carries `isImpersonating`.
 */
export interface ModelAccessUser {
  email: string;
  isImpersonating?: boolean;
}

// An admin acting as someone else is treated as a non-admin here: the run is
// attributed to the impersonated user, so their session must not inherit the
// admin's model selection.
function isImpersonating(user: ModelAccessUser): boolean {
  return 'isImpersonating' in user && user.isImpersonating === true;
}

/**
 * Models this user may run, from `llm`'s catalog in its order: the default for
 * everyone, plus every model the provider can serve that isn't `adminOnly`, or
 * is and the user is an admin. Empty when `llm` is null (unresolvable): no
 * catalog to offer. Drives both the picker's options and the server-side
 * gate, so the two can't drift.
 */
export async function selectableModelsFor(
  user: ModelAccessUser,
  orgId: string,
  llm: LlmProviderConfig | null,
): Promise<ModelOption[]> {
  if (!llm) return [];
  let admin: boolean | undefined;
  const options: ModelOption[] = [];
  for (const m of llm.models) {
    if (m.id !== llm.defaultModel) {
      if (!isModelAvailable(m, llm)) continue;
      if (m.adminOnly) {
        admin ??= !isImpersonating(user) && (await isAdmin(user.email, orgId));
        if (!admin) continue;
      }
    }
    options.push({ id: m.id, label: m.label, description: m.description });
  }
  return options;
}

/**
 * Authorize a client-supplied model. The picker is a convenience; this is the
 * enforcement point. Returns the model to pin the run to, or undefined for the
 * default, which the run resolves itself. Anything unrecognized, unavailable,
 * or unauthorized gets the default silently rather than an error — a stale tab
 * or a revoked admin should keep working, just on the default.
 */
export async function resolveRequestedModel(
  requested: unknown,
  user: ModelAccessUser,
  orgId: string,
  llm: LlmProviderConfig | null,
): Promise<string | undefined> {
  if (!llm || typeof requested !== 'string' || requested === llm.defaultModel) return undefined;
  return (await selectableModelsFor(user, orgId, llm)).some((m) => m.id === requested) ? requested : undefined;
}
