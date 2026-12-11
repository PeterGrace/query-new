import { readFileSync } from 'node:fs';
import { fileURLToPath } from 'node:url';
import { beforeEach, describe, expect, it, vi } from 'vitest';
import { OrgConfigError, parseOrgConfigFiles } from '@/lib/org-config/loader';

const ORG = 'org-a';

const getOrgSection = vi.fn();
vi.mock('@/lib/org-config/current', () => ({ getOrgSection }));

const { applyIsPublic, decideWorkflowRole, getDefaultWorkflowVisibility, isWorkflowVisibility } = await import('./visibility');

const packOrgYaml = readFileSync(fileURLToPath(new URL('../org-config/__fixtures__/packs/example/org.yaml', import.meta.url)), 'utf8');

beforeEach(() => {
  getOrgSection.mockReset();
});

describe('decideWorkflowRole', () => {
  // owner / invited editor / anyone else, on each visibility, signed in from the org.
  it.each([
    ['owner', 'private', 'owner'],
    ['owner', 'link', 'owner'],
    ['owner', 'org', 'owner'],
    ['editor', 'private', 'editor'],
    ['editor', 'link', 'editor'],
    ['editor', 'org', 'editor'],
    [null, 'private', null],
    [null, 'link', 'viewer'],
    [null, 'org', 'viewer'],
  ] as const)('member role %s on a %s app → %s', (memberRole, visibility, expected) => {
    expect(decideWorkflowRole({ memberRole, visibility }, true)).toBe(expected);
  });

  it('gives nobody outside the org a role, members included', () => {
    for (const memberRole of ['owner', 'editor', null]) {
      for (const visibility of ['private', 'link', 'org']) {
        expect(decideWorkflowRole({ memberRole, visibility }, false)).toBeNull();
      }
    }
  });

  it('keeps an unknown visibility or member role closed', () => {
    expect(decideWorkflowRole({ memberRole: null, visibility: 'public' }, true)).toBeNull();
    expect(decideWorkflowRole({ memberRole: 'viewer', visibility: 'private' }, true)).toBeNull();
  });
});

describe('workflows.visibility column', () => {
  // Migration 0052 backfills existing rows ('org' if listed, else 'link');
  // only rows a pre-0052 build inserts take the column default, so it is closed.
  it("defaults to 'private'", async () => {
    const { workflows } = await import('@/lib/db/schema');
    expect(workflows.visibility.default).toBe('private');
    expect(workflows.visibility.notNull).toBe(true);
  });
});

describe('isWorkflowVisibility', () => {
  it('accepts exactly the three values', () => {
    expect(['private', 'link', 'org'].every(isWorkflowVisibility)).toBe(true);
    for (const v of ['public', 'ORG', '', null, undefined, true]) expect(isWorkflowVisibility(v)).toBe(false);
  });
});

describe('applyIsPublic', () => {
  it('leaves the visibility alone without the flag', () => {
    expect(applyIsPublic('private', undefined)).toBe('private');
    expect(applyIsPublic('link', undefined)).toBe('link');
  });

  it('lists the app for true', () => {
    expect(applyIsPublic('private', true)).toBe('org');
    expect(applyIsPublic('link', true)).toBe('org');
  });

  it('unlists an org app for false and never opens a private one', () => {
    expect(applyIsPublic('org', false)).toBe('link');
    expect(applyIsPublic('link', false)).toBe('link');
    expect(applyIsPublic('private', false)).toBe('private');
  });
});

describe('getDefaultWorkflowVisibility', () => {
  it("is 'private' while no org config is saved", async () => {
    getOrgSection.mockResolvedValue(undefined);
    expect(await getDefaultWorkflowVisibility(ORG)).toBe('private');
    expect(getOrgSection).toHaveBeenCalledWith(ORG, 'org');
  });

  it("is 'private' for a saved config that doesn't set it (the schema default)", async () => {
    getOrgSection.mockResolvedValue(parseOrgConfigFiles({ orgYaml: 'org:\n  id: acme\n' }).org.org);
    expect(await getDefaultWorkflowVisibility(ORG)).toBe('private');
  });

  it("is 'link' with a pack that sets it (Example Co)", async () => {
    getOrgSection.mockResolvedValue(parseOrgConfigFiles({ orgYaml: packOrgYaml }).org.org);
    expect(await getDefaultWorkflowVisibility(ORG)).toBe('link');
  });

  it('follows the setting', async () => {
    getOrgSection.mockResolvedValue(
      parseOrgConfigFiles({ orgYaml: 'org:\n  settings:\n    workflowsDefaultVisibility: org\n' }).org.org,
    );
    expect(await getDefaultWorkflowVisibility(ORG)).toBe('org');
  });

  it('fails rather than guess when the org section is invalid', async () => {
    const invalid = new OrgConfigError([{ file: 'org.yaml', path: 'org.settings', message: 'bad' }]);
    getOrgSection.mockImplementation(async () => {
      throw invalid;
    });
    expect(await getDefaultWorkflowVisibility(ORG).catch((e) => e)).toBe(invalid);
  });
});
