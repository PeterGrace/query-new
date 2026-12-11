import { beforeEach, describe, expect, it, vi } from 'vitest';
import { SINGLE_ORG_ID } from '@/lib/db/schema';
import { ORG_CONFIG_SCHEMA_VERSION } from '@/lib/org-config/schema';

/**
 * propose_config_edit: who gets it, the admin check on every call, and that
 * it only ever stores a pending proposal, never a config version. The
 * proposals table and the stored config are in memory.
 */

const admins = vi.hoisted(() => new Set<string>());
vi.mock('@/lib/admin', async (importOriginal) => ({
  ...(await importOriginal<typeof import('@/lib/admin')>()),
  isAdmin: vi.fn(async (email: string, orgId: string) => admins.has(`${orgId} ${email}`)),
}));
vi.mock('@/lib/db', () => ({ db: {} }));
vi.mock('@/lib/roles/manage', () => ({ listUsers: vi.fn(async () => []) }));
vi.mock('@/lib/org-config/store', async (importOriginal) => ({
  ...(await importOriginal<typeof import('@/lib/org-config/store')>()),
  getLatestOrgConfigVersion: vi.fn(async () => ({
    id: 'v-3',
    version: 3,
    orgYaml: 'org:\n  displayName: Acme\n  allowedEmailDomains: [example.com]\n',
    semanticYaml: 'cubes: []\n',
    knowledgeMd: '## Metrics\n\nRevenue is in USD.\n',
    orgId: SINGLE_ORG_ID,
    schemaVersion: ORG_CONFIG_SCHEMA_VERSION,
    createdAt: new Date(),
    createdBy: 'admin@example.com',
    note: null,
  })),
  saveOrgConfigIfLatest: vi.fn(),
  seedOrgConfigIfEmpty: vi.fn(),
}));
vi.mock('@/lib/org-config/save-file', async (importOriginal) => ({
  ...(await importOriginal<typeof import('@/lib/org-config/save-file')>()),
  saveOrgConfigFile: vi.fn(),
}));
const inserted = vi.hoisted(() => [] as unknown[]);
vi.mock('@/lib/org-config/proposals-store', () => ({
  profileEmail: vi.fn(async (id: string) => ({ 'u-admin': 'admin@example.com', 'u-member': 'member@example.com' })[id] ?? null),
  runChat: vi.fn(async () => ({ sessionId: 's-1', messageId: 'm-1' })),
  insertProposal: vi.fn(async (_org: string, row: unknown) => {
    inserted.push(row);
    return { kind: 'created', id: 'p-1' };
  }),
  insertProposalNotifications: vi.fn(),
}));

const { executeProposeConfigEdit, runGetsConfigProposalTool } = await import('./config-proposal');
const store = await import('@/lib/org-config/store');
const saveFile = await import('@/lib/org-config/save-file');

/** Every function that writes an org config version: the tool must reach none of them. */
const configWriters = () => [store.saveOrgConfigIfLatest, store.seedOrgConfigIfEmpty, saveFile.saveOrgConfigFile];

const EDIT = { file: 'knowledge.md', summary: 'Define ARR', rationale: 'ARR excludes trials', edit: { op: 'append_section', heading: 'ARR', text: 'Excludes trials.' } };
const run = { surface: 'chat', plainChat: true, evalRun: false, userId: 'u-admin', orgId: SINGLE_ORG_ID };

beforeEach(() => {
  admins.clear();
  admins.add(`${SINGLE_ORG_ID} admin@example.com`);
  inserted.length = 0;
});

describe('runGetsConfigProposalTool', () => {
  it('is on for a plain web chat run of an admin of the run\'s org', async () => {
    expect(await runGetsConfigProposalTool(run)).toBe(true);
  });

  it('is off for non-admins, and for an admin of another org only', async () => {
    expect(await runGetsConfigProposalTool({ ...run, userId: 'u-member' })).toBe(false);
    expect(await runGetsConfigProposalTool({ ...run, userId: 'u-unknown' })).toBe(false);
    expect(await runGetsConfigProposalTool({ ...run, orgId: 'org-b' })).toBe(false);
  });

  it('is off on every other surface and mode, and for eval runs', async () => {
    for (const surface of ['dashboard', 'drilldown', 'workflow', 'builder', 'certification', 'mcp', 'slack', 'eval', null]) {
      expect(await runGetsConfigProposalTool({ ...run, surface }), String(surface)).toBe(false);
    }
    expect(await runGetsConfigProposalTool({ ...run, plainChat: false })).toBe(false);
    expect(await runGetsConfigProposalTool({ ...run, evalRun: true })).toBe(false);
  });
});

describe('executeProposeConfigEdit', () => {
  const ctx = { userId: 'u-admin', orgId: SINGLE_ORG_ID, runId: 'r-1' };

  it('stores a pending proposal linked to the chat, says it is not saved, and saves no config version', async () => {
    const result = await executeProposeConfigEdit(EDIT, ctx);
    expect(result).toEqual({
      type: 'data',
      data: expect.objectContaining({ proposed: true, saved: false, status: 'pending', id: 'p-1', link: '/settings/admin/files?proposal=p-1' }),
    });
    expect((result as { data: { note: string } }).data.note).toMatch(/NOT changed until an org admin accepts it/);
    expect(inserted).toEqual([expect.objectContaining({ file: 'knowledge.md', baseVersion: 3, createdByUserId: 'u-admin', sessionId: 's-1', messageId: 'm-1' })]);
    for (const write of configWriters()) expect(write).not.toHaveBeenCalled();
  });

  it('never calls a saveOrgConfig* function, whatever the outcome', async () => {
    await executeProposeConfigEdit(EDIT, ctx);
    await executeProposeConfigEdit({ ...EDIT, file: 'org.yaml' }, ctx);
    await executeProposeConfigEdit({ ...EDIT, edit: { op: 'replace', find: 'nowhere', replace: 'x' } }, ctx);
    await executeProposeConfigEdit(EDIT, { ...ctx, userId: 'u-member' });
    const writers = configWriters();
    // The list is every saveOrgConfig* export of both modules, so a new one can't slip past.
    const exported = [...Object.entries(store), ...Object.entries(saveFile)].filter(([name]) => /^(saveOrgConfig|seedOrgConfig)/.test(name)).map(([, fn]) => fn);
    expect(new Set(exported)).toEqual(new Set(writers));
    for (const write of writers) expect(write).not.toHaveBeenCalled();
  });

  it('checks the user is still an admin on every call', async () => {
    expect((await executeProposeConfigEdit(EDIT, ctx)).type).toBe('data');
    admins.clear();
    expect(await executeProposeConfigEdit(EDIT, ctx)).toEqual({ type: 'error', error: 'Not proposed: only an org admin can propose config edits.' });
    expect(await executeProposeConfigEdit(EDIT, { ...ctx, userId: 'u-member' })).toMatchObject({ type: 'error' });
    expect(inserted).toHaveLength(1);
  });

  it('returns a refusal as an error the model can act on', async () => {
    expect(await executeProposeConfigEdit({ ...EDIT, file: 'org.yaml' }, ctx)).toEqual({ type: 'error', error: expect.stringMatching(/^Not proposed: org\.yaml can't be proposed/) });
    expect(await executeProposeConfigEdit({ ...EDIT, edit: { op: 'replace', find: 'EUR', replace: 'x' } }, ctx)).toEqual({ type: 'error', error: expect.stringMatching(/`find` is not in knowledge\.md/) });
    expect(inserted).toEqual([]);
  });
});
