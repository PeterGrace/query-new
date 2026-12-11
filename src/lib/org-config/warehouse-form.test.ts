import { describe, expect, it } from 'vitest';
import { OrgYamlEditError, parseOrgYaml, printOrgYaml, refuseSharedAnchors } from './warehouse-form';

describe('parseOrgYaml', () => {
  it('refuses an org.yaml that is not valid YAML or not a mapping, and takes an empty one', () => {
    expect(() => parseOrgYaml('org: [unclosed\n')).toThrow(OrgYamlEditError);
    expect(() => parseOrgYaml('- a list\n')).toThrow(/isn't a mapping/);
    expect(parseOrgYaml('').contents).toBeNull();
  });
});

describe('printOrgYaml', () => {
  it('prints an unedited file as written: flow sequences unpadded, long lines unfolded, comments kept', () => {
    const yaml = `# Acme\norg:\n  allowedEmailDomains: [acme.com, acme.io] # sign-in\n  note: ${'x'.repeat(200)}\n`;
    expect(printOrgYaml(parseOrgYaml(yaml))).toBe(yaml);
  });
});

describe('refuseSharedAnchors', () => {
  const SHARED = `connections:
  finance:
    type: snowflake
    label: Finance
    default: true
    account: a
    username: &svc SVC_OLD
    auth: &shared
      mode: pat
      secretRef: secret:old
  marketing:
    type: snowflake
    label: Marketing
    account: a
    username: *svc
    auth: *shared
`;
  const refuse = (yaml: string, root: string[]) => () => refuseSharedAnchors(parseOrgYaml(yaml), root);

  it('refuses an edit of nodes another place aliases, naming the aliases', () => {
    expect(refuse(SHARED, ['connections', 'finance'])).toThrow(OrgYamlEditError);
    expect(refuse(SHARED, ['connections', 'finance'])).toThrow(/connections\.finance .*\(\*svc, \*shared\)/);
  });

  it('refuses when the anchor is on the edited node itself or above it', () => {
    const entry = 'connections:\n  finance: &f\n    type: snowflake\n    account: a\nx-copy: *f\n';
    expect(refuse(entry, ['connections', 'finance'])).toThrow(/\(\*f\)/);
    const section = entry.replace('connections:\n', 'connections: &all\n').replace('  finance: &f\n', '  finance:\n').replace('x-copy: *f', 'x-copy: *all');
    expect(refuse(section, ['connections', 'finance'])).toThrow(/\(\*all\)/);
  });

  it('allows an edit of the node holding the aliases, and an anchor nothing aliases', () => {
    expect(refuse(SHARED, ['connections', 'marketing'])).not.toThrow();
    expect(refuse(SHARED.replace(/\n  marketing:[\s\S]*$/, '\n'), ['connections', 'finance'])).not.toThrow();
  });
});
