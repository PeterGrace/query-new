import { readFileSync } from 'node:fs';
import { join } from 'node:path';
import { describe, expect, it } from 'vitest';
import { parse } from 'yaml';
import { parseOrgConfigFiles } from './loader';
import { crossProviderKeyRefusal, LlmFormSchema, LlmYamlEditError, offHostKeyImportRefusal, offHostKeyRefusal, setLlmInOrgYaml } from './llm-form';
import type { LlmSection } from './schema';

/** `yaml` with each `find` replaced once; throws when the fixture no longer has one, so a test can't silently lose what it checks. */
function withEdits(yaml: string, edits: [find: string, replace: string][]): string {
  for (const [find, replace] of edits) {
    if (!yaml.includes(find)) throw new Error(`the example pack fixture has no ${JSON.stringify(find)}`);
    yaml = yaml.replace(find, replace);
  }
  return yaml;
}

const PACK = join(process.cwd(), 'src/lib/org-config/__fixtures__/packs/example');
/** The example pack's org.yaml, with comments in its llm section, which an edit must keep. */
const PACK_ORG_YAML = withEdits(readFileSync(join(PACK, 'org.yaml'), 'utf8'), [
  ['  region: us-east-1\n', '  region: us-east-1\n  # Cross-region inference via bedrock-runtime; the profile and the base URL\n  # must change together (src/lib/agent/provider-config.ts).\n'],
  ['      adminOnly: true\n      enabled: false\n', '      adminOnly: true\n      # Off until the provider can pin Fable to the\n      # retention-enabled project.\n      enabled: false\n'],
  ['  fastModel: claude-haiku-4-5\n', '  fastModel: claude-haiku-4-5 # classifier, memory, research, Slack summaries\n'],
]);
const PACK_FILES = {
  semanticYaml: readFileSync(join(PACK, 'semantic.yaml'), 'utf8'),
  knowledgeMd: readFileSync(join(PACK, 'knowledge.md'), 'utf8'),
};

const packLlm = () => LlmFormSchema.parse(parse(PACK_ORG_YAML).llm);
const llmOf = (orgYaml: string) => LlmFormSchema.parse(parse(orgYaml).llm);
/** Every line but the llm section's. */
const outsideLlm = (orgYaml: string) => orgYaml.replace(/^llm:\n(?:(?: .*)?\n)*/m, '');

describe('setLlmInOrgYaml', () => {
  it("leaves the example pack's org.yaml byte-identical when nothing changed", () => {
    expect(setLlmInOrgYaml(PACK_ORG_YAML, packLlm())).toBe(PACK_ORG_YAML);
  });

  it('edits the pack in place: comments and the other sections kept, and the result validates', () => {
    const llm = packLlm();
    llm.defaultModel = 'claude-fable-5';
    llm.models[1] = { ...llm.models[1], enabled: true, adminOnly: false };
    llm.judgeModel = undefined;
    const out = setLlmInOrgYaml(PACK_ORG_YAML, llm);

    expect(llmOf(out)).toEqual(llm);
    expect(outsideLlm(out)).toBe(outsideLlm(PACK_ORG_YAML));
    expect(out).toContain('  # Cross-region inference via bedrock-runtime; the profile and the base URL\n');
    expect(out).toContain('  fastModel: claude-haiku-4-5 # classifier, memory, research, Slack summaries\n');
    // Edited in place, keeping the comment above it; a value that became the default stays spelled out.
    expect(out).toContain('      # retention-enabled project.\n      enabled: true\n');
    expect(out).toContain('      adminOnly: false\n');
    expect(out).not.toContain('judgeModel');
    expect(() => parseOrgConfigFiles({ orgYaml: out, ...PACK_FILES })).not.toThrow();
  });

  it('keeps a model entry and its comments when a model before it is removed', () => {
    const llm = packLlm();
    llm.models = [llm.models[1]];
    llm.defaultModel = 'claude-fable-5';
    const out = setLlmInOrgYaml(PACK_ORG_YAML, llm);
    expect(llmOf(out).models).toEqual([llm.models[0]]);
    expect(out).toContain('      # Off until the provider can pin Fable to the\n');
    expect(out).not.toContain('Opus 5.5');
  });

  it('adds a new model without the keys that are already the default', () => {
    const llm = packLlm();
    llm.models.push({ id: 'claude-haiku-5-5', adminOnly: false, enabled: true, label: undefined, description: undefined, workspaceId: undefined });
    const out = setLlmInOrgYaml(PACK_ORG_YAML, llm);
    expect(out).toContain('      workspaceId: proj_example0000000000000\n    - id: claude-haiku-5-5\n  defaultModel: claude-opus-5-5\n');
    expect(llmOf(out)).toEqual(llm);
  });

  it('removes unset keys and the models list when it is emptied', () => {
    const llm = LlmFormSchema.parse({ provider: 'anthropic', defaultModel: 'claude-opus-5-5' });
    const out = setLlmInOrgYaml(PACK_ORG_YAML, llm);
    expect(llmOf(out)).toEqual(llm);
    expect(out).toMatch(/^llm:\n  provider: anthropic\n  defaultModel: claude-opus-5-5\n\n/m);
    expect(outsideLlm(out)).toBe(outsideLlm(PACK_ORG_YAML));
  });

  it('adds keys next to their neighbours in schema order', () => {
    const orgYaml = 'org:\n  id: acme\nllm:\n  defaultModel: claude-opus-5-5 # the default\n';
    const llm = LlmFormSchema.parse({ provider: 'bedrock', region: 'eu-west-1', defaultModel: 'claude-opus-5-5', fastModel: 'claude-haiku-5-5' });
    expect(setLlmInOrgYaml(orgYaml, llm)).toBe(
      'org:\n  id: acme\nllm:\n  provider: bedrock\n  region: eu-west-1\n  defaultModel: claude-opus-5-5 # the default\n  fastModel: claude-haiku-5-5\n',
    );
  });

  it('starts the section when org.yaml has none', () => {
    const llm = LlmFormSchema.parse({
      defaultModel: 'claude-opus-5-5',
      apiKeyRef: 'secret:ANTHROPIC',
      models: [{ id: 'claude-opus-5-5', label: 'Opus' }, { id: 'claude-fable-5', adminOnly: true }],
    });
    const orgYaml = '# Acme\norg:\n  id: acme # ours\n';
    const out = setLlmInOrgYaml(orgYaml, llm);
    expect(out).toBe(
      '# Acme\norg:\n  id: acme # ours\nllm:\n  provider: anthropic\n  apiKeyRef: secret:ANTHROPIC\n  models:\n' +
        '    - id: claude-opus-5-5\n      label: Opus\n    - id: claude-fable-5\n      adminOnly: true\n  defaultModel: claude-opus-5-5\n',
    );
    expect(llmOf(out)).toEqual(llm);
    expect(llmOf(setLlmInOrgYaml('', llm))).toEqual(llm);
    expect(llmOf(setLlmInOrgYaml('llm:\n', llm))).toEqual(llm);
  });

  it('refuses a stored org.yaml that is not valid YAML or not a mapping', () => {
    const llm = LlmFormSchema.parse({ defaultModel: 'claude-opus-5-5' });
    expect(() => setLlmInOrgYaml('org: [', llm)).toThrow(LlmYamlEditError);
    expect(() => setLlmInOrgYaml('- a\n', llm)).toThrow(LlmYamlEditError);
  });

  it("switches the pack's Bedrock section to Bolt, dropping the Bedrock-only settings", () => {
    const llm = LlmFormSchema.parse({ provider: 'bolt', apiKeyRef: 'secret:BOLT', defaultModel: 'max' });
    const out = setLlmInOrgYaml(PACK_ORG_YAML, llm);
    expect(llmOf(out)).toEqual(llm);
    expect(outsideLlm(out)).toBe(outsideLlm(PACK_ORG_YAML));
    expect(() => parseOrgConfigFiles({ orgYaml: out, ...PACK_FILES })).not.toThrow();
  });
});

describe('setLlmInOrgYaml with several providers', () => {
  const BASE = 'llm:\n  provider: anthropic # primary\n  apiKeyRef: secret:ANTHROPIC\n  models:\n    - id: claude-opus-5-5\n  defaultModel: claude-opus-5-5\n';

  it('adds providers and the model routing in schema order, and round-trips them', () => {
    const llm = llmOf(BASE);
    llm.providers = [{ id: 'oai', provider: 'openai', apiKeyRef: 'secret:OPENAI' }];
    llm.models = [
      { ...llm.models[0], fallbacks: ['gpt'] },
      { id: 'gpt', model: 'gpt-6.2-sol', provider: 'oai', adminOnly: false, enabled: true },
    ];
    const out = setLlmInOrgYaml(BASE, llm);
    expect(llmOf(out)).toEqual(llm);
    expect(out).toContain('  provider: anthropic # primary\n');
    expect(out).toContain('  apiKeyRef: secret:ANTHROPIC\n  providers:\n    - id: oai\n      provider: openai\n      apiKeyRef: secret:OPENAI\n  models:\n');
    expect(out).toContain('    - id: gpt\n      model: gpt-6.2-sol\n      provider: oai\n');
    expect(out).toContain('      fallbacks:\n        - gpt\n');
    expect(() => parseOrgConfigFiles({ orgYaml: out })).not.toThrow();
  });

  it('removes the providers list and a model\'s fallbacks when they are emptied', () => {
    const withAll = 'llm:\n  provider: anthropic\n  providers:\n    - id: oai # gateway\n      provider: openai\n  models:\n    - id: m\n      fallbacks: [n]\n    - id: n\n  defaultModel: m\n';
    const llm = llmOf(withAll);
    llm.providers = [];
    llm.models = llm.models.map((m) => ({ ...m, fallbacks: [] }));
    const out = setLlmInOrgYaml(withAll, llm);
    expect(out).not.toContain('providers');
    expect(out).not.toContain('fallbacks');
  });
});

describe('offHostKeyRefusal', () => {
  const bolt = (extra: Record<string, unknown> = {}) => LlmFormSchema.parse({ provider: 'bolt', apiKeyRef: 'secret:BOLT', defaultModel: 'max', ...extra });
  const anthropic = LlmFormSchema.parse({ apiKeyRef: 'secret:ANTHROPIC', defaultModel: 'claude-opus-5-5' });

  // Bolt's default endpoint receives the key just as a typed base URL does.
  it('treats a new key on Bolt without a base URL as a new pairing with bolt.new', () => {
    expect(offHostKeyRefusal(bolt({ apiKeyRef: 'secret:ANTHROPIC' }), anthropic)).toMatch(/^bolt\.new is not api\.anthropic\.com, api\.openai\.com, openrouter\.ai or a Bedrock endpoint/);
    expect(offHostKeyRefusal(bolt(), null)).toMatch(/^bolt\.new /);
    expect(offHostKeyImportRefusal(bolt(), null)).toMatch(/^bolt\.new .*\(secret:BOLT\)/);
  });

  it('keeps the stored Bolt pairing, with the default spelled out or not', () => {
    expect(offHostKeyRefusal(bolt(), bolt())).toBeNull();
    expect(offHostKeyRefusal(bolt(), bolt({ baseUrl: 'https://bolt.new/api/inference' }))).toBeNull();
    expect(offHostKeyRefusal(bolt({ baseUrl: 'https://bolt.new/api/inference' }), bolt())).toBeNull();
    expect(offHostKeyRefusal(anthropic, anthropic)).toBeNull();
  });
});

describe('crossProviderKeyRefusal', () => {
  const llm = (provider: LlmSection['provider'], apiKeyRef: string): LlmSection => ({ ...LlmFormSchema.parse({ defaultModel: 'm' }), provider, apiKeyRef });

  it("refuses another provider's deployment key, naming both", () => {
    expect(crossProviderKeyRefusal(llm('anthropic', 'env:AWS_BEARER_TOKEN_BEDROCK'))).toBe(
      "AWS_BEARER_TOKEN_BEDROCK is the deployment's Bedrock key, and this config would send it to Anthropic. Leave the key unset for the deployment's Anthropic key, or pick an org secret",
    );
    // Bolt has no deployment key to fall back to (and the schema refuses an env: key there first).
    expect(crossProviderKeyRefusal(llm('bolt', 'env:ANTHROPIC_API_KEY'))).toBe(
      "ANTHROPIC_API_KEY is the deployment's Anthropic key, and this config would send it to Bolt. Pick an org secret",
    );
    expect(crossProviderKeyRefusal(llm('bolt', 'secret:BOLT'))).toBeNull();
  });
});
