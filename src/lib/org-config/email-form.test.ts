import { describe, expect, it, vi } from 'vitest';
import { parse } from 'yaml';
import { ORG_CONFIG_SCHEMA_VERSION } from './schema';

vi.mock('./secrets', () => ({ listOrgSecretNames: vi.fn(async () => [{ name: 'RESEND', updatedAt: new Date() }]) }));

const { EmailFormSchema, emailSaveIssue, EmailYamlEditError, setEmailInOrgYaml, storedEmailSection } = await import('./email-form');

const RESEND = EmailFormSchema.parse({ provider: 'resend', from: 'mail@acme.com', resend: { apiKeyRef: 'secret:RESEND' } });
const SMTP = EmailFormSchema.parse({ provider: 'smtp', from: 'mail@acme.com', smtp: { host: 'smtp.acme.com', username: 'u', passwordRef: 'secret:PW' } });

describe('setEmailInOrgYaml', () => {
  it('adds the section and keeps the rest of the file, comments included', () => {
    const yaml = setEmailInOrgYaml('# Acme\norg:\n  id: acme # the slug\n', RESEND);
    expect(yaml).toContain('# Acme\norg:\n  id: acme # the slug\n');
    expect(parse(yaml).email).toEqual(RESEND);
  });

  it('edits a stored section key by key, keeping its comments, and writes no default it did not spell out', () => {
    const stored = 'email:\n  provider: smtp # ours\n  from: old@acme.com\n  smtp:\n    host: old.acme.com # relay\n';
    const yaml = setEmailInOrgYaml(stored, SMTP);
    expect(yaml).toContain('provider: smtp # ours');
    expect(yaml).toContain('host: smtp.acme.com # relay');
    expect(yaml).not.toContain('port:');
    expect(yaml).not.toContain('secure:');
    expect(parse(yaml).email).toEqual({ provider: 'smtp', from: 'mail@acme.com', smtp: { host: 'smtp.acme.com', username: 'u', passwordRef: 'secret:PW' } });
  });

  it("keeps only the chosen provider's block when switching", () => {
    const yaml = setEmailInOrgYaml(setEmailInOrgYaml('', SMTP), RESEND);
    expect(parse(yaml).email).toEqual(RESEND);
  });

  it('refuses a stored org.yaml it cannot edit', () => {
    expect(() => setEmailInOrgYaml('org: [', RESEND)).toThrow(EmailYamlEditError);
    expect(() => setEmailInOrgYaml('- a\n- b\n', RESEND)).toThrow(EmailYamlEditError);
  });
});

describe('emailSaveIssue', () => {
  it('needs each secret the sender names to exist', async () => {
    expect(await emailSaveIssue('org-b', RESEND)).toBeNull();
    expect(await emailSaveIssue('org-b', SMTP)).toEqual({ path: 'smtp.passwordRef', message: expect.stringContaining('No org secret named "PW"') });
    expect(await emailSaveIssue('org-b', EmailFormSchema.parse({ provider: 'smtp', from: 'a@acme.com', smtp: { host: 'h' } }))).toBeNull();
  });
});

describe('storedEmailSection', () => {
  it('is the stored section, or null when there is none or it does not validate', () => {
    expect(storedEmailSection(null)).toBeNull();
    expect(storedEmailSection({ orgYaml: 'org:\n  id: acme\n', semanticYaml: '', knowledgeMd: '', schemaVersion: ORG_CONFIG_SCHEMA_VERSION })).toBeNull();
    expect(storedEmailSection({ orgYaml: 'email:\n  provider: resend\n  from: x\n', semanticYaml: '', knowledgeMd: '', schemaVersion: ORG_CONFIG_SCHEMA_VERSION })).toBeNull();
    expect(storedEmailSection({ orgYaml: setEmailInOrgYaml('', RESEND), semanticYaml: '', knowledgeMd: '', schemaVersion: ORG_CONFIG_SCHEMA_VERSION })).toEqual(RESEND);
  });
});
