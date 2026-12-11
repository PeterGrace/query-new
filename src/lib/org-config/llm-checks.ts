import { isDeepStrictEqual } from 'node:util';
import { allEndpoints, catalogEntryFor, endpointFor, isModelAvailable, providerConfigIssues, resolveLlmProviderConfig } from '@/lib/agent/provider-config';
import { usesDeploymentSettings } from '@/lib/orgs/platform';
import { crossProviderKeyRefusal, llmEndpointSections } from './llm-form';
import type { LlmSection } from './schema';
import { orgSecretRef } from './secret-names';
import { envRefRefusal, listOrgSecretNames } from './secrets';

/**
 * Why every run would fail when they read their key from `ref`: an `env:` ref
 * whose variable isn't set on this deployment. `explicit` is whether the
 * config names the ref (else it's the deployment default); `wayOut` is the
 * fix offered besides setting the variable. Null when the key is there.
 */
export function missingEnvKeyMessage(ref: string, explicit: boolean, wayOut: string): string | null {
  if (!ref.startsWith('env:')) return null;
  const name = ref.slice('env:'.length);
  if (process.env[name]) return null;
  return `${explicit ? name : `The deployment default key, ${name},`} is not set on this deployment, so every run would fail. ${wayOut}, or set ${name}`;
}

/** Why an org other than the deployment's may not save an `llm` section without an API key. */
export const NO_KEY_REFUSAL =
  'Pick the API key: this organization has no default key, so every run would fail without one. Save the key as an org secret in Settings → Admin → Secrets first';

/** A setting of the `llm` section (`baseUrl`, `apiKeyRef`, …) and why it can't be saved. */
export interface LlmSaveIssue {
  path: string;
  message: string;
  /** The caller's off-host key refusal: the one issue a confirmation may override. */
  offHost?: true;
}

/**
 * Why saving `llm` would break every run and LLM call, or send its API key
 * where it shouldn't go; null when it can be saved. Run by every save of the
 * section: Settings → Admin → LLM and the org config import. `offHostRefusal`
 * is the caller's off-host key rule (offHostKeyRefusal and its import
 * counterpart differ only in the way out they offer), given the section
 * stored now. `keepStoredKeyless`: a whole-file save (the import, Config files)
 * may keep a stored keyless section as it is, so an org that has one can still
 * save its other settings; the LLM page, which saves this section alone, can't.
 */
export async function llmSaveIssue(
  orgId: string,
  llm: LlmSection,
  stored: LlmSection | null,
  offHostRefusal: (llm: LlmSection, stored: LlmSection | null) => string | null,
  { keepStoredKeyless = false }: { keepStoredKeyless?: boolean } = {},
): Promise<LlmSaveIssue | null> {
  // Every run falls back to the default, and every helper call uses the fast or
  // judge model; one the provider can't serve (Fable on Bedrock without a
  // project) would fail all of them. Switched off still counts as servable:
  // these run regardless. A fast or judge model need not be listed, and its
  // entry is found by bare id, as the runtime finds its project.
  const config = resolveLlmProviderConfig(llm, orgId);
  for (const [setting, role] of [['defaultModel', 'default'], ['fastModel', 'fast model'], ['judgeModel', 'judge model']] as const) {
    const id = config[setting];
    const entry = catalogEntryFor(id, config) ?? { id, label: id, adminOnly: false, enabled: true, workspaceId: undefined };
    if (!isModelAvailable({ ...entry, id, enabled: true }, config)) {
      return { path: setting, message: `${id} can't run on ${endpointFor(id, config).provider} without a Bedrock project: list it under models with its project, or choose another ${role}` };
    }
  }
  // A fallback its provider can't serve would be skipped at every failover, unnoticed.
  for (const [i, model] of config.models.entries()) {
    for (const [j, fallbackId] of (model.fallbacks ?? []).entries()) {
      const fallback = config.models.find((m) => m.id === fallbackId);
      if (fallback && !isModelAvailable({ ...fallback, enabled: true }, config)) {
        return {
          path: `models.${i}.fallbacks.${j}`,
          message: `${fallbackId} can't run on ${endpointFor(fallbackId, config).provider} without a Bedrock project, so it could never serve as a fallback: give it its project, or remove it`,
        };
      }
    }
  }
  // Settings every client build refuses (a profile/endpoint mismatch, a /v1
  // base URL) would fail every run and LLM call from the moment they're saved.
  const providerIssue = providerConfigIssues(config)[0];
  if (providerIssue) {
    const index = providerIssue.endpointId === undefined ? -1 : (llm.providers ?? []).findIndex((p) => p.id === providerIssue.endpointId);
    return { path: index < 0 ? providerIssue.setting : `providers.${index}.${providerIssue.setting}`, message: providerIssue.message };
  }

  // The key rules, for the top-level provider and then each llm.providers[]
  // entry: each sends its own key to its own endpoint.
  // Paired by id: allEndpoints follows its endpoints object, which lists integer-like ids first.
  const views = allEndpoints(config);
  const ids = [undefined, ...(llm.providers ?? []).map((p) => p.id)];
  const endpoints = llmEndpointSections(llm, stored).map((e, i) => ({ ...e, resolvedKeyRef: views.find((v) => v.endpointId === ids[i])!.apiKeyRef }));
  // Only the deployment's own org has a default key (src/lib/orgs/platform.ts).
  const keptKeyless = keepStoredKeyless && isDeepStrictEqual(llm, stored);
  // Every off-host endpoint in one refusal: one confirmation approves them all,
  // so it must have shown them all.
  const offHost = endpoints.flatMap(({ at, section, stored: storedSection }) => {
    const message = offHostRefusal(section, storedSection);
    return message ? [{ at, message }] : [];
  });
  if (offHost.length > 0) return { path: `${offHost[0].at}baseUrl`, message: offHost.map((o) => o.message).join('. '), offHost: true };
  for (const { at, section, resolvedKeyRef } of endpoints) {
    // Refused for another org at save anyway (store.ts); refused first here so
    // the env presence check below can't tell it which variables are set.
    if (section.apiKeyRef?.startsWith('env:') && !usesDeploymentSettings(orgId)) return { path: `${at}apiKeyRef`, message: envRefRefusal(section.apiKeyRef) };
    if (!section.apiKeyRef && !usesDeploymentSettings(orgId) && !keptKeyless) {
      return { path: `${at}apiKeyRef`, message: NO_KEY_REFUSAL };
    }
    const crossKey = crossProviderKeyRefusal(section);
    if (crossKey) return { path: `${at}apiKeyRef`, message: crossKey };
    const keyRef = section.apiKeyRef;
    // Only the deployment's org reads env: another org got here with a secret:
    // key or a kept keyless section, and is never told which env vars are set.
    const missingKey = usesDeploymentSettings(orgId) ? missingEnvKeyMessage(resolvedKeyRef, Boolean(keyRef), 'Pick an org secret') : null;
    if (missingKey) return { path: `${at}apiKeyRef`, message: missingKey };
    if (keyRef?.startsWith('secret:') && !(await listOrgSecretNames(orgId)).some((s) => orgSecretRef(s.name) === keyRef)) {
      return { path: `${at}apiKeyRef`, message: `No org secret named "${keyRef.slice('secret:'.length)}". Add it under Settings → Admin → Secrets first` };
    }
  }
  return null;
}
