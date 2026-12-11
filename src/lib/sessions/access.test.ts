import { readFileSync } from 'node:fs';
import { fileURLToPath } from 'node:url';
import { beforeEach, describe, expect, it, vi } from 'vitest';
import { OrgConfigError, parseOrgConfigFiles } from '@/lib/org-config/loader';

/**
 * getSessionAccess: role as before, plus canView, where
 * org.settings.sessionsDefaultVisibility decides what a signed-in user with no
 * grant gets. The DB is mocked: each select resolves to the next queued rows
 * (the session with its paper, if any, then the caller's membership).
 */

const selectResults: unknown[][] = [];
const where = () => Promise.resolve(selectResults.shift() ?? []);
vi.mock('@/lib/db', () => ({ db: { select: () => ({ from: () => ({ leftJoin: () => ({ where }), where }) }) } }));

const getOrgSection = vi.fn();
vi.mock('@/lib/org-config/current', () => ({ getOrgSection }));

const { canDownloadQueries, getSessionAccess, getSessionsDefaultVisibility } = await import('./access');

const read = (rel: string) => readFileSync(fileURLToPath(new URL(rel, new URL('../../../', import.meta.url))), 'utf8');
const packOrg = parseOrgConfigFiles({ orgYaml: read('src/lib/org-config/__fixtures__/packs/example/org.yaml') }).org.org;
const orgWith = (sessionsDefaultVisibility: 'private' | 'org') =>
  parseOrgConfigFiles({ orgYaml: `org:\n  settings:\n    sessionsDefaultVisibility: ${sessionsDefaultVisibility}\n` }).org.org;

const OWNER = 'owner';
const ORG = 'org-1';
const session = (over: Partial<{ viewAccess: 'private' | 'org'; editAccess: 'private' | 'org' }> = {}) => ({
  userId: OWNER,
  viewAccess: 'private',
  editAccess: 'private',
  title: 'T',
  ...over,
});

beforeEach(() => {
  selectResults.length = 0;
  getOrgSection.mockReset();
});

describe('canDownloadQueries', () => {
  it.each(['owner', 'editor', 'viewer'] as const)('lets a %s on a private session download', (role) => {
    expect(canDownloadQueries({ role, viewAccess: 'private' })).toBe(true);
  });

  it('lets a user with no role download from an org-viewable session', () => {
    expect(canDownloadQueries({ role: null, viewAccess: 'org' })).toBe(true);
  });

  it('refuses a user with no role on a private session, even one who may view it', () => {
    expect(canDownloadQueries({ role: null, viewAccess: 'private' })).toBe(false);
  });
});

describe('getSessionsDefaultVisibility', () => {
  it("is 'private' while no org config is saved", async () => {
    getOrgSection.mockResolvedValue(undefined);
    expect(await getSessionsDefaultVisibility(ORG)).toBe('private');
    expect(getOrgSection).toHaveBeenCalledWith(ORG, 'org');
  });

  it("is 'private' for a saved config that doesn't set it", async () => {
    getOrgSection.mockResolvedValue(parseOrgConfigFiles({ orgYaml: 'org:\n  id: acme\n' }).org.org);
    expect(await getSessionsDefaultVisibility(ORG)).toBe('private');
  });

  it("is 'org' with a pack that sets it (Example Co)", async () => {
    getOrgSection.mockResolvedValue(packOrg);
    expect(await getSessionsDefaultVisibility(ORG)).toBe('org');
  });
});

describe('getSessionAccess', () => {
  it('returns null for a session that does not exist', async () => {
    selectResults.push([]);
    expect(await getSessionAccess('s1', 'u', ORG)).toBeNull();
  });

  // [who, session, membership row, default] → role, canView
  it.each([
    ['owner', session(), null, 'private', 'owner', true],
    ['editor member', session(), { role: 'editor' }, 'private', 'editor', true],
    ['viewer member', session(), { role: 'viewer' }, 'private', 'viewer', true],
    ['org-wide editor', session({ editAccess: 'org' }), null, 'private', 'editor', true],
    ['non-member, org-viewable session', session({ viewAccess: 'org' }), null, 'private', null, true],
    ['non-member, private default', session(), null, 'private', null, false],
    ['non-member, org default', session(), null, 'org', null, true],
  ] as const)('%s', async (who, row, member, defaultVisibility, role, canView) => {
    const userId = who === 'owner' ? OWNER : 'u';
    selectResults.push([row]);
    if (userId !== OWNER) selectResults.push(member ? [member] : []);
    getOrgSection.mockResolvedValue(orgWith(defaultVisibility));
    const access = await getSessionAccess('s1', userId, ORG);
    expect(access?.role).toBe(role);
    expect(access?.canView).toBe(canView);
  });

  it('a non-member cannot view while no org config is saved', async () => {
    selectResults.push([session()], []);
    getOrgSection.mockResolvedValue(undefined);
    expect((await getSessionAccess('s1', 'u', ORG))?.canView).toBe(false);
  });

  it("a non-member can view under a pack that sets it 'org' (Example Co)", async () => {
    selectResults.push([session()], []);
    getOrgSection.mockResolvedValue(packOrg);
    expect((await getSessionAccess('s1', 'u', ORG))?.canView).toBe(true);
  });

  it('reads the config only for a user with no grant on a non-public session', async () => {
    getOrgSection.mockRejectedValue(new OrgConfigError([{ file: 'org.yaml', path: 'org', message: 'bad' }]));
    selectResults.push([session()]);
    expect((await getSessionAccess('s1', OWNER, ORG))?.canView).toBe(true);
    selectResults.push([session()], [{ role: 'viewer' }]);
    expect((await getSessionAccess('s1', 'u', ORG))?.canView).toBe(true);
    selectResults.push([session({ viewAccess: 'org' })], []);
    expect((await getSessionAccess('s1', 'u', ORG))?.canView).toBe(true);
    expect(getOrgSection).not.toHaveBeenCalled();
  });

  // "Everyone in <org>" (POST /members { everyone: true }) sets edit 'org': it
  // is a grant, so it opens a private-default session to every user without
  // reading the setting, and DELETE ?everyone=1 hides the session again.
  it('an Everyone share opens a private-default session until it is revoked', async () => {
    getOrgSection.mockRejectedValue(new OrgConfigError([{ file: 'org.yaml', path: 'org', message: 'bad' }]));
    selectResults.push([session({ editAccess: 'org' })], []);
    expect(await getSessionAccess('s1', 'u', ORG)).toMatchObject({ role: 'editor', canView: true });
    expect(getOrgSection).not.toHaveBeenCalled();

    getOrgSection.mockResolvedValue(orgWith('private'));
    selectResults.push([session({ editAccess: 'private' })], []);
    expect(await getSessionAccess('s1', 'u', ORG)).toMatchObject({ role: null, canView: false });
  });

  describe("a paper's session", () => {
    // The session row joined to its paper. The session's own flags are left
    // 'org' to prove they don't count: the paper's do.
    const paperSession = (paper: { viewAccess: 'private' | 'org' | 'public'; editAccess?: 'private' | 'org' }) => ({
      ...session({ viewAccess: 'org', editAccess: 'org' }),
      paperUserId: OWNER,
      paperViewAccess: paper.viewAccess,
      paperEditAccess: paper.editAccess ?? 'private',
    });

    // [who, paper, membership row] → role, canView
    it.each([
      ['owner', paperSession({ viewAccess: 'private' }), null, 'owner', true],
      ['invited editor', paperSession({ viewAccess: 'private' }), { role: 'editor', invitedBy: OWNER }, 'editor', true],
      ['invited viewer', paperSession({ viewAccess: 'private' }), { role: 'viewer', invitedBy: OWNER }, 'viewer', true],
      // Auto-joined by a build without the isPaperSession guard.
      ['uninvited editor row, private paper', paperSession({ viewAccess: 'private' }), { role: 'editor', invitedBy: null }, null, false],
      ['uninvited editor row, org paper', paperSession({ viewAccess: 'org' }), { role: 'editor', invitedBy: null }, 'viewer', true],
      ['non-member, private paper', paperSession({ viewAccess: 'private' }), null, null, false],
      ['non-member, org paper', paperSession({ viewAccess: 'org' }), null, 'viewer', true],
      ['non-member, org-editable paper', paperSession({ viewAccess: 'org', editAccess: 'org' }), null, 'editor', true],
    ] as const)('%s', async (who, row, member, role, canView) => {
      const userId = who === 'owner' ? OWNER : 'u';
      selectResults.push([row]);
      if (userId !== OWNER) selectResults.push(member ? [member] : []);
      getOrgSection.mockResolvedValue(orgWith('private'));
      const access = await getSessionAccess('s1', userId, ORG);
      expect(access?.role).toBe(role);
      expect(access?.canView).toBe(canView);
    });

    it("ignores sessionsDefaultVisibility 'org': a non-member cannot view a private paper's session", async () => {
      getOrgSection.mockResolvedValue(orgWith('org'));
      // Sharing synced the session's own flags to the paper's.
      selectResults.push([{ ...paperSession({ viewAccess: 'private' }), viewAccess: 'private', editAccess: 'private' }], []);
      expect(await getSessionAccess('s1', 'u', ORG)).toMatchObject({ role: null, canView: false });
      expect(getOrgSection).not.toHaveBeenCalled();
    });

    it("reports the paper's sharing, so canDownloadQueries agrees", async () => {
      selectResults.push([paperSession({ viewAccess: 'private' })], []);
      const priv = (await getSessionAccess('s1', 'u', ORG))!;
      expect(priv).toMatchObject({ viewAccess: 'private', editAccess: 'private' });
      expect(canDownloadQueries(priv)).toBe(false);
      selectResults.push([paperSession({ viewAccess: 'public', editAccess: 'org' })], []);
      expect(await getSessionAccess('s1', 'u', ORG)).toMatchObject({ viewAccess: 'org', editAccess: 'org', ownerId: OWNER });
    });
  });

  it('fails closed for a user with no grant when the org section is invalid', async () => {
    const invalid = new OrgConfigError([{ file: 'org.yaml', path: 'org', message: 'bad' }]);
    getOrgSection.mockImplementation(async () => {
      throw invalid;
    });
    selectResults.push([session()], []);
    expect(await getSessionAccess('s1', 'u', ORG).catch((e) => e)).toBe(invalid);
  });
});
