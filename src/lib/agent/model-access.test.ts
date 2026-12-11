import { afterEach, describe, expect, it, vi } from 'vitest';
import { SINGLE_ORG_ID } from '@/lib/db/schema';
import { parseOrgConfigFiles } from '@/lib/org-config/loader';
import { resolveLlmProviderConfig } from './provider-config';

// `admin.ts` reads roles from the database, so it is stubbed; the catalog comes
// from the real resolveLlmProviderConfig, so these cover the access rules over
// the same catalog a run sees.
const isAdmin = vi.hoisted(() => vi.fn(async (email: string, _orgId: string) => email === 'admin@example.com'));
vi.mock('@/lib/admin', () => ({ isAdmin }));

const { selectableModelsFor, resolveRequestedModel } = await import('./model-access');

const ADMIN = { email: 'admin@example.com' };
const USER = { email: 'user@example.com' };
const ORG = 'org-a';

const OPUS = { id: 'claude-opus-5-5', label: 'Opus 5.5', description: 'Default. Fast, strong on agentic analysis.' };
const FABLE = { id: 'claude-fable-5', label: 'Fable 5', description: 'Most capable, slower and ~2x the cost.' };

// Nothing stored: the built-in catalog from env, Fable servable (Bedrock with its project).
function envLlm(env: Record<string, string> = {}) {
  vi.stubEnv('LLM_PROVIDER', 'bedrock');
  vi.stubEnv('ANTHROPIC_WORKSPACE_ID', 'proj_test');
  vi.stubEnv('FABLE_ENABLED', undefined);
  for (const [k, v] of Object.entries(env)) vi.stubEnv(k, v);
  return resolveLlmProviderConfig(undefined, SINGLE_ORG_ID);
}

function configuredLlm(yaml: string) {
  return resolveLlmProviderConfig(parseOrgConfigFiles({ orgYaml: `llm:\n${yaml}` }).org.llm, SINGLE_ORG_ID);
}

// An org with its own catalog: a default, an open alternative, an admin-only one, a disabled one.
const ORG_CATALOG = `  provider: anthropic
  models:
    - id: claude-sonnet-5-5
      label: Sonnet
    - id: claude-opus-5-5
      label: Opus
      description: Deeper.
    - id: claude-fable-5
      label: Fable
      adminOnly: true
    - id: claude-haiku-5-5
      enabled: false
  defaultModel: claude-sonnet-5-5
`;

afterEach(() => {
  vi.unstubAllEnvs();
  isAdmin.mockClear();
});

describe('selectableModelsFor, nothing configured', () => {
  it('offers non-admins only the default', async () => {
    expect(await selectableModelsFor(USER, ORG, envLlm())).toEqual([OPUS]);
  });

  it('offers admins the full set', async () => {
    expect(await selectableModelsFor(ADMIN, ORG, envLlm())).toEqual([OPUS, FABLE]);
    // Admin of the org the request acts in.
    expect(isAdmin).toHaveBeenCalledWith(ADMIN.email, ORG);
  });

  it('drops Fable when the provider cannot serve it', async () => {
    expect(await selectableModelsFor(ADMIN, ORG, envLlm({ ANTHROPIC_WORKSPACE_ID: '' }))).toEqual([OPUS]);
    expect(await selectableModelsFor(ADMIN, ORG, envLlm({ FABLE_ENABLED: 'false' }))).toEqual([OPUS]);
  });

  it('treats an impersonating admin as a non-admin', async () => {
    // The run is attributed to the impersonated user, so their session must not
    // inherit the admin's model.
    expect(await selectableModelsFor({ email: ADMIN.email, isImpersonating: true }, ORG, envLlm())).toEqual([OPUS]);
  });
});

describe('selectableModelsFor, a configured catalog', () => {
  it('offers everyone the default and the models not marked adminOnly, in catalog order', async () => {
    expect((await selectableModelsFor(USER, ORG, configuredLlm(ORG_CATALOG))).map((m) => m.id)).toEqual([
      'claude-sonnet-5-5',
      'claude-opus-5-5',
    ]);
  });

  it('adds the adminOnly ones for admins, never a disabled one', async () => {
    expect(await selectableModelsFor(ADMIN, ORG, configuredLlm(ORG_CATALOG))).toEqual([
      { id: 'claude-sonnet-5-5', label: 'Sonnet', description: undefined },
      { id: 'claude-opus-5-5', label: 'Opus', description: 'Deeper.' },
      { id: 'claude-fable-5', label: 'Fable', description: undefined },
    ]);
  });

  it('only asks whether the user is an admin when an adminOnly model is on offer', async () => {
    await selectableModelsFor(USER, ORG, configuredLlm('  provider: anthropic\n  models:\n    - id: a\n    - id: b\n  defaultModel: a'));
    expect(isAdmin).not.toHaveBeenCalled();
  });

  it('always offers the default, even marked adminOnly or disabled', async () => {
    const llm = configuredLlm('  provider: anthropic\n  models:\n    - id: a\n      adminOnly: true\n      enabled: false\n  defaultModel: a');
    expect((await selectableModelsFor(USER, ORG, llm)).map((m) => m.id)).toEqual(['a']);
  });

  it('offers just the default when no models are listed, labelled with its id', async () => {
    expect(await selectableModelsFor(ADMIN, ORG, configuredLlm('  provider: anthropic\n  defaultModel: claude-opus-5-5'))).toEqual([
      { id: 'claude-opus-5-5', label: 'claude-opus-5-5', description: undefined },
    ]);
  });

  it('drops a model that needs a Bedrock project it lacks', async () => {
    const llm = configuredLlm(
      '  provider: bedrock\n  models:\n    - id: claude-opus-5-5\n    - id: claude-fable-5\n  defaultModel: claude-opus-5-5',
    );
    expect((await selectableModelsFor(ADMIN, ORG, llm)).map((m) => m.id)).toEqual(['claude-opus-5-5']);
  });
});

describe('an unresolvable provider config (null)', () => {
  it('offers nothing', async () => {
    expect(await selectableModelsFor(ADMIN, ORG, null)).toEqual([]);
  });

  it('runs an admin request for Fable on the default', async () => {
    expect(await resolveRequestedModel('claude-fable-5', ADMIN, ORG, null)).toBeUndefined();
  });
});

describe('resolveRequestedModel', () => {
  it('honors an admin request for Fable', async () => {
    expect(await resolveRequestedModel('claude-fable-5', ADMIN, ORG, envLlm())).toBe('claude-fable-5');
  });

  it('downgrades a non-admin request for Fable', async () => {
    // The security boundary: the client picker is cosmetic, this is enforcement.
    expect(await resolveRequestedModel('claude-fable-5', USER, ORG, envLlm())).toBeUndefined();
  });

  it('downgrades an admin request when Fable is unavailable', async () => {
    expect(await resolveRequestedModel('claude-fable-5', ADMIN, ORG, envLlm({ FABLE_ENABLED: 'false' }))).toBeUndefined();
  });

  it('pins a non-admin to an open model of a configured catalog, but not to an adminOnly or disabled one', async () => {
    const llm = configuredLlm(ORG_CATALOG);
    expect(await resolveRequestedModel('claude-opus-5-5', USER, ORG, llm)).toBe('claude-opus-5-5');
    expect(await resolveRequestedModel('claude-fable-5', USER, ORG, llm)).toBeUndefined();
    expect(await resolveRequestedModel('claude-haiku-5-5', ADMIN, ORG, llm)).toBeUndefined();
  });

  it('leaves the default unpinned', async () => {
    expect(await resolveRequestedModel('claude-opus-5-5', ADMIN, ORG, envLlm())).toBeUndefined();
  });

  it('defaults on anything unrecognized', async () => {
    // A stale tab or a hand-rolled request must not put an arbitrary string on
    // the wire, and must not error either.
    for (const bad of [undefined, null, '', 'claude-opus-4-8', 'gpt-4', 42, {}]) {
      expect(await resolveRequestedModel(bad, ADMIN, ORG, envLlm())).toBeUndefined();
    }
  });
});
