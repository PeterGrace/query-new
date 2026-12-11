import { readFileSync } from 'node:fs';
import { join } from 'node:path';
import { describe, expect, it } from 'vitest';
import { parse } from 'yaml';
import {
  connectorFormSpec,
  ConnectorYamlEditError,
  INTEGRATION_NAMES,
  isIntegrationName,
  secretRefsOf,
  setIntegrationInOrgYaml,
  settingsOfEdit,
  storedIntegrations,
  validateIntegrationSettings,
} from './connector-form';
import { parseOrgConfigFiles } from './loader';
import { PACK_INTEGRATIONS } from './schema';

const PACK = join(process.cwd(), 'src/lib/org-config/__fixtures__/packs/example');
const FIXTURE_ORG_YAML = readFileSync(join(PACK, 'org.yaml'), 'utf8');
/** The example pack's org.yaml, with a comment in its dbt section, which an edit must keep. */
const PACK_ORG_YAML = FIXTURE_ORG_YAML.replace('    root: dbt_project/\n', '    root: dbt_project/ # the project inside the repo\n');
const ACME = '# Acme\norg:\n  id: acme\n  displayName: Acme\nintegrations:\n  linear:\n    apiKeyRef: secret:LINEAR # rotated yearly\n    allowedTeamKeys: [ENG, DAT]\n  sentry:\n    tokenRef: secret:SENTRY\n    orgSlug: acme\n';

describe('connector form', () => {
  it('lists every integrations key of the schema, and nothing else', () => {
    expect(INTEGRATION_NAMES).toEqual(['dbt', 'github', 'linear', 'sentry', 'front', 'mintlify', 'incidentIo', 'stripe', 'bolt', 'mcp', 'slack', ...Object.keys(PACK_INTEGRATIONS)]);
    expect(isIntegrationName('linear')).toBe(true);
    expect(isIntegrationName('toString')).toBe(false);
    expect(isIntegrationName('warehouse')).toBe(false);
  });

  it('generates each field from the schema: kind, description, default and enum options', () => {
    const linear = connectorFormSpec('linear');
    expect(linear.yamlOnly).toEqual([]);
    expect(linear.fields.map((f) => [f.name, f.kind])).toEqual([
      ['enabled', 'boolean'],
      ['apiKeyRef', 'secret'],
      ['allowedTeamKeys', 'string-array'],
      ['enableDataRequests', 'boolean'],
      ['requestTeamKey', 'string'],
      ['requestLabel', 'string'],
    ]);
    expect(linear.fields[0]).toMatchObject({ defaultValue: true, description: expect.stringContaining('turn the integration off') });
    expect(linear.fields[3]).toMatchObject({ defaultValue: false });
  });

  it('offers every secret reference as a picker, never free text', () => {
    for (const name of INTEGRATION_NAMES) {
      for (const field of connectorFormSpec(name).fields) {
        if (field.name.endsWith('Ref')) expect(field.kind, `${name}.${field.name}`).toBe('secret');
      }
    }
  });

  it('leaves fields it cannot render to the YAML editor', () => {
    expect(connectorFormSpec('front').yamlOnly).toEqual(['minRequestSpacingMs']);
    expect(connectorFormSpec('dbt').yamlOnly).toEqual(['appId', 'installationId']);
  });

  it('validates one integration strictly', () => {
    expect(validateIntegrationSettings('sentry', { tokenRef: 'secret:S', orgSlug: 'acme' })).toMatchObject({ ok: true });
    expect(validateIntegrationSettings('sentry', { orgSlug: 'acme' })).toEqual({
      ok: false,
      issues: [{ path: 'tokenRef', message: 'Required when the integration is enabled' }],
    });
    // Disabled, the required settings may be missing.
    expect(validateIntegrationSettings('sentry', { enabled: false })).toMatchObject({ ok: true });
    const unknown = validateIntegrationSettings('sentry', { tokenRef: 'secret:S', orgSlug: 'acme', typo: 1 });
    expect(unknown.ok).toBe(false);
  });

  it('never echoes an inline secret in a validation issue', () => {
    const pasted = 'sntrys_inline_token_value';
    const result = validateIntegrationSettings('sentry', { tokenRef: pasted, orgSlug: 'acme' });
    expect(result.ok).toBe(false);
    expect(JSON.stringify(result)).not.toContain(pasted);
  });

  it('lists only well-formed secret references', () => {
    expect(secretRefsOf('mintlify', { tokenRef: 'secret:MINT', projectIdRef: 'env:MINTLIFY_PRODUCT_ID', projectId: 'p' })).toEqual([
      { field: 'tokenRef', ref: 'secret:MINT' },
      { field: 'projectIdRef', ref: 'env:MINTLIFY_PRODUCT_ID' },
    ]);
    expect(secretRefsOf('mintlify', { tokenRef: 'raw-token' })).toEqual([]);
  });

  it("lists the secret references inside a list's items, by item", () => {
    const servers = [{ name: 'A', url: 'https://a.example/mcp', tokenRef: 'secret:A' }, { name: 'B', url: 'https://b.example/mcp' }, { tokenRef: 'pasted-value' }, 'junk'];
    expect(secretRefsOf('mcp', { servers })).toEqual([{ field: 'servers.0.tokenRef', ref: 'secret:A' }]);
  });
});

describe('storedIntegrations', () => {
  it('reads each stored integration as written, comments kept, defaults not filled in', () => {
    const stored = storedIntegrations(ACME);
    expect(Object.keys(stored)).toEqual(['linear', 'sentry']);
    expect(stored.linear).toEqual({
      settings: { apiKeyRef: 'secret:LINEAR', allowedTeamKeys: ['ENG', 'DAT'] },
      yaml: 'apiKeyRef: secret:LINEAR # rotated yearly\nallowedTeamKeys: [ENG, DAT]\n',
    });
  });

  it('is empty when nothing is configured', () => {
    expect(storedIntegrations('org:\n  id: acme\n')).toEqual({});
    expect(storedIntegrations('org:\n  id: acme\nintegrations: {}\n')).toEqual({});
    expect(storedIntegrations('')).toEqual({});
  });

  it('reads a key with no value as no settings, and skips keys this build does not know', () => {
    expect(storedIntegrations('integrations:\n  linear:\n  future: {a: 1}\n')).toEqual({ linear: { settings: {}, yaml: '' } });
  });

  it('reads the example pack', () => {
    const stored = storedIntegrations(PACK_ORG_YAML);
    expect(stored.linear?.settings).toMatchObject({ apiKeyRef: 'env:LINEAR_API_KEY', requestTeamKey: 'DATA' });
    for (const [name, entry] of Object.entries(stored)) {
      expect(validateIntegrationSettings(name as never, entry!.settings), name).toMatchObject({ ok: true });
    }
  });

  it('refuses an org.yaml it cannot edit safely', () => {
    expect(() => storedIntegrations('org: [')).toThrow(ConnectorYamlEditError);
    expect(() => storedIntegrations('- a\n- b\n')).toThrow(ConnectorYamlEditError);
  });
});

describe('settingsOfEdit', () => {
  it('drops undefined form values, and parses YAML edits', () => {
    expect(settingsOfEdit({ settings: { orgSlug: 'acme', apiUrl: undefined } })).toEqual({ orgSlug: 'acme' });
    expect(settingsOfEdit({ yaml: 'orgSlug: acme\n' })).toEqual({ orgSlug: 'acme' });
    expect(settingsOfEdit({ yaml: '' })).toEqual({});
  });

  it('rejects YAML that is not a mapping', () => {
    expect(() => settingsOfEdit({ yaml: '- a' })).toThrow('must be a YAML mapping');
    expect(() => settingsOfEdit({ yaml: 'a: [' })).toThrow(ConnectorYamlEditError);
  });
});

describe('setIntegrationInOrgYaml', () => {
  it('changes only the edited keys: comments, flow lists and other sections are kept', () => {
    const out = setIntegrationInOrgYaml(ACME, 'linear', {
      settings: { apiKeyRef: 'secret:LINEAR', allowedTeamKeys: ['ENG', 'DAT'], enabled: false },
    });
    expect(out).toBe(ACME.replace('allowedTeamKeys: [ENG, DAT]\n', 'allowedTeamKeys: [ENG, DAT]\n    enabled: false\n'));
  });

  it('removes keys a form edit leaves out', () => {
    const out = setIntegrationInOrgYaml(ACME, 'linear', { settings: { apiKeyRef: 'secret:LINEAR' } });
    expect(parse(out).integrations.linear).toEqual({ apiKeyRef: 'secret:LINEAR' });
    expect(out).toContain('# rotated yearly');
    expect(parse(out).integrations.sentry).toEqual({ tokenRef: 'secret:SENTRY', orgSlug: 'acme' });
  });

  it('replaces the section with a YAML edit, its comments included', () => {
    const out = setIntegrationInOrgYaml(ACME, 'sentry', { yaml: '# EU org\ntokenRef: secret:SENTRY_EU\norgSlug: acme-eu\n' });
    expect(out).toContain('  sentry:\n    # EU org\n    tokenRef: secret:SENTRY_EU\n    orgSlug: acme-eu\n');
    expect(out.startsWith('# Acme\norg:')).toBe(true);
    expect(parse(out).integrations.linear).toEqual({ apiKeyRef: 'secret:LINEAR', allowedTeamKeys: ['ENG', 'DAT'] });
  });

  it('adds the section, and integrations itself, when absent', () => {
    expect(setIntegrationInOrgYaml('org:\n  id: acme\n', 'sentry', { settings: { orgSlug: 'acme' } })).toBe(
      'org:\n  id: acme\nintegrations:\n  sentry:\n    orgSlug: acme\n',
    );
    expect(setIntegrationInOrgYaml('org:\n  id: acme\nintegrations: {}\n', 'sentry', { settings: { orgSlug: 'acme' } })).toBe(
      'org:\n  id: acme\nintegrations:\n  sentry:\n    orgSlug: acme\n',
    );
  });

  it('keeps the example pack valid and otherwise unchanged when one connector is disabled', () => {
    // dbt: its quoted appId, commented root and long lists are the easiest to reprint wrong.
    expect(PACK_ORG_YAML).not.toBe(FIXTURE_ORG_YAML);
    const settings = storedIntegrations(PACK_ORG_YAML).dbt!.settings;
    const out = setIntegrationInOrgYaml(PACK_ORG_YAML, 'dbt', { settings: { ...settings, enabled: false } });
    expect(out).toBe(PACK_ORG_YAML.replace(/(\n {4}tokenRef: env:GITHUB_PERSONAL_ACCESS_TOKEN\n)/, '$1    enabled: false\n'));
    expect(out).not.toBe(PACK_ORG_YAML);
    const semanticYaml = readFileSync(join(PACK, 'semantic.yaml'), 'utf8');
    const knowledgeMd = readFileSync(join(PACK, 'knowledge.md'), 'utf8');
    expect(() => parseOrgConfigFiles({ orgYaml: out, semanticYaml, knowledgeMd })).not.toThrow();
  });
});
