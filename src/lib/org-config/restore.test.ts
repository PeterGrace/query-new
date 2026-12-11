import { readFileSync } from 'node:fs';
import { join } from 'node:path';
import { describe, expect, it } from 'vitest';
import { checkRestore, type RestorableVersion } from './restore';
import { ORG_CONFIG_SCHEMA_VERSION } from './schema';

const pack = (file: string) => readFileSync(join(process.cwd(), 'src/lib/org-config/__fixtures__/packs/example', file), 'utf8');

const ACME = '# Acme\norg:\n  id: acme\n  allowedEmailDomains: [acme.com]\n';

function version(n: number, overrides: Partial<RestorableVersion> = {}): RestorableVersion {
  return { version: n, schemaVersion: ORG_CONFIG_SCHEMA_VERSION, orgYaml: ACME, semanticYaml: '', knowledgeMd: `notes ${n}`, evalsYaml: '', ...overrides };
}

describe('checkRestore', () => {
  it('restores the files as stored, flagging no sign-in change when org and auth are the same', () => {
    const check = checkRestore(version(2), version(5));
    expect(check).toMatchObject({
      ok: true,
      files: { orgYaml: ACME, semanticYaml: '', knowledgeMd: 'notes 2', evalsYaml: '' },
      changesSignIn: false,
    });
    expect(check.ok && check.signIn.org.allowedEmailDomains).toEqual(['acme.com']);
  });

  it("reports the latest version's allowed domains", () => {
    const latest = version(5, { orgYaml: 'org:\n  id: acme\n  allowedEmailDomains: [acme.com, gmail.com]\n' });
    expect(checkRestore(version(2), latest)).toMatchObject({ ok: true, allowedNow: ['acme.com', 'gmail.com'] });
  });

  it("reports no allowed domains when the latest version's don't read", () => {
    expect(checkRestore(version(2), version(5, { orgYaml: 'org: [not, a, mapping]\n' }))).toMatchObject({ ok: true, allowedNow: [] });
  });

  it('flags a sign-in change when the domains, the company name or the methods differ', () => {
    const before = version(2, { orgYaml: 'org:\n  id: acme\n  allowedEmailDomains: [acme.io]\n' });
    expect(checkRestore(before, version(5))).toMatchObject({ ok: true, changesSignIn: true });
    const renamed = version(2, { orgYaml: 'org:\n  id: acme\n  displayName: Acme Inc\n  allowedEmailDomains: [acme.com]\n' });
    expect(checkRestore(renamed, version(5))).toMatchObject({ ok: true, changesSignIn: true });
    const withDev = version(2, { orgYaml: ACME + 'auth:\n  providers:\n    - type: dev\n' });
    expect(checkRestore(withDev, version(5))).toMatchObject({ ok: true, changesSignIn: true });
  });

  it('flags a sign-in change when only the email section differs and the version offers email-link', () => {
    const emailLinkOnly = ACME + 'auth:\n  providers:\n    - type: email-link\n';
    const withSender = emailLinkOnly + 'email:\n  provider: resend\n  from: noreply@acme.com\n  resend:\n    apiKeyRef: secret:RESEND\n';
    expect(checkRestore(version(2, { orgYaml: emailLinkOnly }), version(5, { orgYaml: withSender }))).toMatchObject({ ok: true, changesSignIn: true });
    expect(checkRestore(version(2, { orgYaml: withSender }), version(5, { orgYaml: withSender }))).toMatchObject({ ok: true, changesSignIn: false });
  });

  it("doesn't flag a change in the email section alone when the version doesn't offer email-link", () => {
    const withSender = ACME + 'email:\n  provider: resend\n  from: noreply@acme.com\n  resend:\n    apiKeyRef: secret:RESEND\n';
    expect(checkRestore(version(2), version(5, { orgYaml: withSender }))).toMatchObject({ ok: true, changesSignIn: false });
  });

  it("flags a sign-in change when the latest version's sign-in sections don't read", () => {
    const latest = version(5, { orgYaml: 'org:\n  id: acme\n  allowedEmailDomains: 7\n' });
    expect(checkRestore(version(2), latest)).toMatchObject({ ok: true, changesSignIn: true });
  });

  it('restores the example pack over an admin-edited config as a sign-in change', () => {
    const packVersion = version(1, { orgYaml: pack('org.yaml'), semanticYaml: pack('semantic.yaml'), knowledgeMd: pack('knowledge.md') });
    const check = checkRestore(packVersion, version(3));
    expect(check).toMatchObject({ ok: true, changesSignIn: true });
    expect(check.ok && check.signIn.org.allowedEmailDomains).toEqual(['example.com']);
    expect(checkRestore(packVersion, { ...packVersion, version: 3, knowledgeMd: 'edited' })).toMatchObject({ ok: true, changesSignIn: false });
  });

  it('refuses the current version', () => {
    expect(checkRestore(version(5), version(5))).toMatchObject({ ok: false, reason: 'current' });
  });

  it("refuses a version saved under a schema newer than this build's", () => {
    const check = checkRestore(version(2, { schemaVersion: ORG_CONFIG_SCHEMA_VERSION + 1 }), version(5));
    expect(check).toMatchObject({ ok: false, reason: 'newer-schema' });
    expect(!check.ok && check.message).toContain(`schema ${ORG_CONFIG_SCHEMA_VERSION + 1}`);
  });

  it('refuses an older-schema version only when a migration would rewrite it', () => {
    const renameDomains = (docs: { org: Record<string, unknown>; semantic: Record<string, unknown>; knowledge: string }) => {
      const org = docs.org.org as Record<string, unknown> | undefined;
      if (!org || !('domains' in org)) return docs;
      const { domains, ...rest } = org;
      return { ...docs, org: { ...docs.org, org: { ...rest, allowedEmailDomains: domains } } };
    };
    const options = { schemaVersion: 2, migrations: [renameDomains] };
    const old = version(2, { schemaVersion: 1, orgYaml: 'org:\n  id: acme\n  domains: [acme.com]\n' });
    expect(checkRestore(old, version(5, { schemaVersion: 2 }), options)).toMatchObject({ ok: false, reason: 'needs-migration' });
    // The migration leaves this one as it is, so its text is already in schema 2's shape.
    expect(checkRestore(version(2, { schemaVersion: 1 }), version(5, { schemaVersion: 2 }), options)).toMatchObject({ ok: true });
    const throwing = { schemaVersion: 2, migrations: [() => { throw new Error('boom'); }] };
    expect(checkRestore(version(2, { schemaVersion: 1 }), version(5), throwing)).toMatchObject({ ok: false, reason: 'needs-migration' });
  });

  it("refuses a version that doesn't validate strictly, with the issues", () => {
    const check = checkRestore(version(2, { orgYaml: ACME + 'removedField: 1\n' }), version(5));
    expect(check).toMatchObject({ ok: false, reason: 'invalid' });
    expect(!check.ok && check.issues).toEqual([expect.objectContaining({ file: 'org.yaml' })]);
    expect(checkRestore(version(2, { orgYaml: 'org: [\n' }), version(5))).toMatchObject({ ok: false, reason: 'invalid' });
  });
});
