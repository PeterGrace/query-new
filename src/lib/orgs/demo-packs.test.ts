import { mkdirSync, mkdtempSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import path from 'node:path';
import { afterEach, beforeEach, describe, expect, it } from 'vitest';
import { declaredDemoPacks, demoOrgSlugs, readDemoPack } from './demo-packs';

// Reading packs/<name>/demo from a scratch app root: what it takes from the
// demo directory, what from the pack, and every file it refuses.

const ORG_YAML = 'org:\n  displayName: Globex\n  allowedEmailDomains: [example.com]\n';
const DEMO_YAML = 'slug: globex\nsecrets:\n  GLOBEX_DEMO_TOKEN: GLOBEX_TOKEN\n';
const ROLES_YAML = 'owners: [Owner@Example.com]\nadmins: [owner@example.com, admin@example.com]\n';

let root: string;

function writePack(name: string, files: Record<string, string>) {
  for (const [rel, text] of Object.entries(files)) {
    const file = path.join(root, 'packs', name, rel);
    mkdirSync(path.dirname(file), { recursive: true });
    writeFileSync(file, text);
  }
}

function writeDemo(name: string, overrides: Partial<Record<'demo.yaml' | 'roles.yaml' | 'org.yaml', string>> = {}) {
  writePack(name, {
    'org.yaml': 'org:\n  displayName: Globex (deployment)\n',
    'semantic.yaml': 'cubes: []\n',
    'knowledge.md': '### Globex facts\n',
    'demo/demo.yaml': DEMO_YAML,
    'demo/roles.yaml': ROLES_YAML,
    'demo/org.yaml': ORG_YAML,
    ...Object.fromEntries(Object.entries(overrides).map(([file, text]) => [`demo/${file}`, text])),
  });
}

beforeEach(() => {
  root = mkdtempSync(path.join(tmpdir(), 'demo-packs-'));
});

afterEach(() => {
  rmSync(root, { recursive: true, force: true });
});

describe('declaredDemoPacks', () => {
  it('reads a comma-separated list of pack names, trimmed and de-duplicated', () => {
    expect(declaredDemoPacks(undefined)).toEqual([]);
    expect(declaredDemoPacks(' ')).toEqual([]);
    expect(declaredDemoPacks(' acme, globex ,acme,')).toEqual(['acme', 'globex']);
  });

  it('refuses anything but a bare name under the packs directory', () => {
    expect(() => declaredDemoPacks('acme,./mine')).toThrow('DEMO_ORG_PACKS: "./mine" is not a pack name under the packs directory');
    expect(() => declaredDemoPacks('/etc/pack')).toThrow(/not a pack name/);
  });
});

describe('readDemoPack', () => {
  it("takes org.yaml from demo/ and the rest of the config from the pack", () => {
    writeDemo('globex');
    const demo = readDemoPack('globex', root);
    expect(demo).toMatchObject({ pack: 'globex', label: 'packs/globex/demo', slug: 'globex', name: 'Globex' });
    expect(demo.files).toEqual({ orgYaml: ORG_YAML, semanticYaml: 'cubes: []\n', knowledgeMd: '### Globex facts\n', evalsYaml: '' });
    expect(demo.secrets).toEqual([{ name: 'GLOBEX_DEMO_TOKEN', env: 'GLOBEX_TOKEN' }]);
  });

  it('normalizes the seeds; an email in both lists is an owner', () => {
    writeDemo('globex');
    expect(readDemoPack('globex', root)).toMatchObject({ owners: ['owner@example.com'], admins: ['admin@example.com'] });
  });

  it('allows a demo with no secrets', () => {
    writeDemo('globex', { 'demo.yaml': 'slug: globex\n' });
    expect(readDemoPack('globex', root).secrets).toEqual([]);
  });

  it.each([
    ['a slug that is not DNS-label shaped', { 'demo.yaml': 'slug: Globex_Demo\n' }, /demo\.yaml is invalid/],
    ['a reserved slug', { 'demo.yaml': 'slug: admin\n' }, /demo\.yaml is invalid: [\s\S]*is reserved/],
    ['an unknown key', { 'demo.yaml': 'slug: globex\nname: Globex\n' }, /demo\.yaml is invalid/],
    ['an env var name that is not one', { 'demo.yaml': 'slug: globex\nsecrets:\n  GLOBEX_DEMO_TOKEN: globex-token\n' }, /demo\.yaml is invalid/],
    ['a secret name the store refuses', { 'demo.yaml': 'slug: globex\nsecrets:\n  "ghp_abc": GLOBEX_TOKEN\n' }, /secret ghp_abc: This looks like a key/],
    ['a deploy-level secret copied into the org', { 'demo.yaml': 'slug: globex\nsecrets:\n  GLOBEX_DB: DATABASE_PASSWORD\n' }, /DATABASE_PASSWORD is a deploy-level secret/],
    ['roles with no owner', { 'roles.yaml': 'owners: []\nadmins: [admin@example.com]\n' }, /roles\.yaml is invalid: [\s\S]*at least one owner/],
    ['roles with no owners list', { 'roles.yaml': 'admins: [admin@example.com]\n' }, /roles\.yaml is invalid: [\s\S]*at owners/],
    ['an invalid email', { 'roles.yaml': 'owners: [not-an-email]\n' }, /roles\.yaml is invalid/],
    ['an org.yaml with no displayName', { 'org.yaml': 'org:\n  allowedEmailDomains: [example.com]\n' }, /org\.displayName names the org and is required/],
    ['an org.yaml that does not validate', { 'org.yaml': `${ORG_YAML}unknownKey: 1\n` }, /unknownKey/],
  ])('refuses %s', (_, overrides, error) => {
    writeDemo('globex', overrides);
    expect(() => readDemoPack('globex', root)).toThrow(error);
  });

  it('fails on a pack with no demo directory', () => {
    writePack('plain', { 'org.yaml': ORG_YAML });
    expect(() => readDemoPack('plain', root)).toThrow(/ENOENT/);
  });
});

describe('demoOrgSlugs', () => {
  it('is the slugs of the declared packs, read per call', () => {
    writeDemo('globex');
    writeDemo('initech', { 'demo.yaml': 'slug: initech-demo\n' });
    expect([...demoOrgSlugs({}, root)]).toEqual([]);
    expect([...demoOrgSlugs({ DEMO_ORG_PACKS: 'globex,initech' }, root)]).toEqual(['globex', 'initech-demo']);
    expect([...demoOrgSlugs({ DEMO_ORG_PACKS: 'initech' }, root)]).toEqual(['initech-demo']);
  });

  it('reserves nothing for a pack it cannot read, or a malformed list', () => {
    writeDemo('globex');
    writePack('broken', { 'org.yaml': ORG_YAML });
    expect([...demoOrgSlugs({ DEMO_ORG_PACKS: 'broken,globex' }, root)]).toEqual(['globex']);
    expect([...demoOrgSlugs({ DEMO_ORG_PACKS: './globex' }, root)]).toEqual([]);
  });
});
