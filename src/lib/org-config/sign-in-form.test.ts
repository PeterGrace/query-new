import { readFileSync } from 'node:fs';
import { join } from 'node:path';
import { describe, expect, it } from 'vitest';
import { parseOrgConfigFiles } from './loader';
import { setSignInInOrgYaml, SignInFormSchema, signInFormFromSections, SignInYamlEditError, type SignInForm } from './sign-in-form';

/** `yaml` with each `find` replaced once; throws when the fixture no longer has one, so a test can't silently lose what it checks. */
function withEdits(yaml: string, edits: [find: string, replace: string][]): string {
  for (const [find, replace] of edits) {
    if (!yaml.includes(find)) throw new Error(`the example pack fixture has no ${JSON.stringify(find)}`);
    yaml = yaml.replace(find, replace);
  }
  return yaml;
}

/** The example pack's org.yaml, with comments on the sign-in lines, which an edit must keep. */
const PACK_ORG_YAML = withEdits(readFileSync(join(process.cwd(), 'src/lib/org-config/__fixtures__/packs/example/org.yaml'), 'utf8'), [
  ['  allowedEmailDomains: [example.com]\n', '  allowedEmailDomains: [example.com] # src/lib/auth/validation.ts\n'],
  ['    - type: trusted-header\n', "    # oauth2-proxy in front of the ingress authenticates every request\n    # and passes the user's email in this header.\n    - type: trusted-header\n"],
]);

function sections(orgYaml: string) {
  const { org } = parseOrgConfigFiles({ orgYaml });
  return { org: org.org, auth: org.auth };
}

function formOf(orgYaml: string): SignInForm {
  return signInFormFromSections(sections(orgYaml));
}

const GOOGLE = { type: 'google' as const, clientId: 'google-id', clientSecretRef: 'secret:GOOGLE_SECRET' };

describe('setSignInInOrgYaml', () => {
  it('leaves the example pack byte-identical when nothing changed', () => {
    expect(setSignInInOrgYaml(PACK_ORG_YAML, formOf(PACK_ORG_YAML))).toBe(PACK_ORG_YAML);
  });

  it('edits only the sign-in lines of the example pack, keeping comments and other sections', () => {
    const form = formOf(PACK_ORG_YAML);
    const out = setSignInInOrgYaml(PACK_ORG_YAML, {
      ...form,
      displayName: 'Example Co Inc',
      allowedEmailDomains: ['example.com', 'example.org'],
    });
    expect(out).toContain('  displayName: Example Co Inc\n');
    // The list keeps its flow style and its trailing comment.
    expect(out).toContain('  allowedEmailDomains: [example.com, example.org] # src/lib/auth/validation.ts\n');
    expect(out).toContain('    # oauth2-proxy in front of the ingress authenticates every request');
    const changed = out.split('\n').filter((line, i) => line !== PACK_ORG_YAML.split('\n')[i]);
    expect(changed).toHaveLength(2);

    const before = parseOrgConfigFiles({ orgYaml: PACK_ORG_YAML }).org;
    const after = parseOrgConfigFiles({ orgYaml: out }).org;
    expect({ ...after, org: { ...after.org, displayName: before.org.displayName, allowedEmailDomains: before.org.allowedEmailDomains } }).toEqual(before);
  });

  it('edits a provider of the same type in place, keeping its comment', () => {
    const form = formOf(PACK_ORG_YAML);
    const out = setSignInInOrgYaml(PACK_ORG_YAML, { ...form, providers: [{ type: 'trusted-header', emailHeader: 'X-Forwarded-Email' }] });
    expect(out).toContain('    # and passes the user\'s email in this header.\n    - type: trusted-header\n      emailHeader: X-Forwarded-Email\n');
  });

  it('replaces, adds and removes providers', () => {
    const form = formOf(PACK_ORG_YAML);
    const oidc = { type: 'oidc' as const, name: 'Okta', issuer: 'https://acme.okta.com', clientId: 'okta-id', clientSecretRef: 'secret:OKTA' };
    const two = setSignInInOrgYaml(PACK_ORG_YAML, { ...form, providers: [GOOGLE, oidc] });
    expect(sections(two).auth.providers).toEqual([GOOGLE, oidc]);
    // A different type replaces the entry whole: no trusted-header key is left on it.
    expect(two).not.toContain('emailHeader');

    const one = setSignInInOrgYaml(two, { ...form, providers: [oidc] });
    expect(sections(one).auth.providers).toEqual([oidc]);

    const none = setSignInInOrgYaml(one, { ...form, providers: [] });
    expect(sections(none).auth.providers).toEqual([]);
  });

  it('drops keys a provider no longer has', () => {
    const oidc = { type: 'oidc' as const, name: 'Okta', issuer: 'https://acme.okta.com', clientId: 'okta-id', clientSecretRef: 'secret:OKTA' };
    const yaml = setSignInInOrgYaml('org:\n  allowedEmailDomains: [acme.com]\n', { allowedEmailDomains: ['acme.com'], providers: [oidc] });
    const { name: _name, ...unnamed } = oidc;
    const out = setSignInInOrgYaml(yaml, { allowedEmailDomains: ['acme.com'], providers: [unnamed] });
    expect(out).not.toContain('Okta');
    expect(sections(out).auth.providers).toEqual([unnamed]);
  });

  it('removes displayName when cleared', () => {
    const out = setSignInInOrgYaml(PACK_ORG_YAML, { ...formOf(PACK_ORG_YAML), displayName: undefined });
    expect(out).not.toContain('displayName');
    expect(sections(out).org.id).toBe('example');
  });

  it('adds missing keys next to their neighbours, and starts missing sections', () => {
    const yaml = '# acme\norg:\n  id: acme\n  appUrl: https://q.acme.com\nllm:\n  provider: anthropic\n';
    const out = setSignInInOrgYaml(yaml, { displayName: 'Acme', allowedEmailDomains: ['acme.com'], providers: [GOOGLE] });
    expect(out).toBe(
      '# acme\norg:\n  id: acme\n  displayName: Acme\n  allowedEmailDomains:\n    - acme.com\n  appUrl: https://q.acme.com\nllm:\n  provider: anthropic\nauth:\n  providers:\n    - type: google\n      clientId: google-id\n      clientSecretRef: secret:GOOGLE_SECRET\n',
    );
  });

  it('writes nothing for empty values the file never had', () => {
    const yaml = 'org:\n  id: acme\n';
    expect(setSignInInOrgYaml(yaml, { allowedEmailDomains: [], providers: [] })).toBe(yaml);
  });

  it('fills an empty or null-section file', () => {
    const form = { displayName: 'Acme', allowedEmailDomains: ['acme.com'], providers: [GOOGLE] };
    for (const yaml of ['', 'org:\nauth:\n']) {
      const out = setSignInInOrgYaml(yaml, form);
      expect(signInFormFromSections(sections(out))).toEqual(form);
    }
  });

  it('refuses a file that is not YAML or not a mapping', () => {
    expect(() => setSignInInOrgYaml('org: [', formOf(PACK_ORG_YAML))).toThrow(SignInYamlEditError);
    expect(() => setSignInInOrgYaml('- a\n', formOf(PACK_ORG_YAML))).toThrow(SignInYamlEditError);
  });
});

describe('SignInFormSchema', () => {
  it('is strict and normalises domains like saving does', () => {
    expect(SignInFormSchema.parse({ allowedEmailDomains: [' Acme.COM '], providers: [] })).toEqual({ allowedEmailDomains: ['acme.com'], providers: [] });
    expect(SignInFormSchema.safeParse({ allowedEmailDomains: [], providers: [], appUrl: 'https://x.dev' }).success).toBe(false);
    expect(SignInFormSchema.safeParse({ allowedEmailDomains: ['@acme.com'], providers: [] }).success).toBe(false);
    expect(SignInFormSchema.safeParse({ allowedEmailDomains: ['acme.com'], providers: [{ type: 'google', clientId: 'x', clientSecretRef: 'hunter2' }] }).success).toBe(false);
  });
});
