import { beforeEach, describe, expect, it, vi } from 'vitest';

/**
 * Access rules for the dashboardId / workflowId a chat request asks to run
 * against. The DB is mocked: each select resolves to the next queued row set.
 */

const selectResults: unknown[][] = [];

vi.mock('@/lib/db', () => ({
  db: {
    select: () => ({
      from: () => ({
        where: async () => selectResults.shift() ?? [],
      }),
    }),
  },
}));

// The one workflow access rule lives in getWorkflowRole; mock it per test.
const getWorkflowRole = vi.fn();
vi.mock('@/lib/agent/tools/workflow-app', () => ({ getWorkflowRole }));

const { checkRunTargetAccess } = await import('./run-target-access');

const OWNER = 'owner-1';
const OTHER = 'user-2';
const ORG = 'org-1';

beforeEach(() => {
  selectResults.length = 0;
  getWorkflowRole.mockReset();
});

describe('checkRunTargetAccess', () => {
  it('allows a request with no dashboard or workflow', async () => {
    expect(await checkRunTargetAccess({}, OTHER, ORG)).toBeNull();
  });

  describe('dashboard', () => {
    it('allows the owner', async () => {
      selectResults.push([{ userId: OWNER, viewAccess: 'private', editAccess: 'private' }]);
      expect(await checkRunTargetAccess({ dashboardId: 'd1' }, OWNER, ORG)).toBeNull();
    });

    it('forbids a non-owner', async () => {
      selectResults.push([{ userId: OWNER, viewAccess: 'private', editAccess: 'private' }]);
      expect(await checkRunTargetAccess({ dashboardId: 'd1' }, OTHER, ORG)).toEqual({ error: 'Forbidden', status: 403 });
    });

    it('forbids a non-owner on a public (view-only) dashboard', async () => {
      selectResults.push([{ userId: OWNER, viewAccess: 'public', editAccess: 'private' }]);
      expect(await checkRunTargetAccess({ dashboardId: 'd1' }, OTHER, ORG)).toEqual({ error: 'Forbidden', status: 403 });
    });

    it('allows anyone when the owner shared it with *@example.com', async () => {
      selectResults.push([{ userId: OWNER, viewAccess: 'private', editAccess: 'org' }]);
      expect(await checkRunTargetAccess({ dashboardId: 'd1' }, OTHER, ORG)).toBeNull();
    });

    it('returns 404 for a missing dashboard', async () => {
      selectResults.push([]);
      expect(await checkRunTargetAccess({ dashboardId: 'd1' }, OWNER, ORG)).toMatchObject({ status: 404 });
    });
  });

  describe('workflow', () => {
    it('allows the owner', async () => {
      selectResults.push([{ id: 'w1' }]);
      getWorkflowRole.mockResolvedValue('owner');
      expect(await checkRunTargetAccess({ workflowId: 'w1' }, OWNER, ORG)).toBeNull();
    });

    it('allows a company viewer of a workflow that is not listed in Explore', async () => {
      // Regression: the first ask() from an app opened by link has no bound
      // session, and used to 403 unless the workflow was public.
      selectResults.push([{ id: 'w1' }]);
      getWorkflowRole.mockResolvedValue('viewer');
      expect(await checkRunTargetAccess({ workflowId: 'w1' }, OTHER, ORG)).toBeNull();
      expect(getWorkflowRole).toHaveBeenCalledWith('w1', OTHER, ORG);
    });

    it('forbids a user getWorkflowRole gives no role', async () => {
      selectResults.push([{ id: 'w1' }]);
      getWorkflowRole.mockResolvedValue(null);
      expect(await checkRunTargetAccess({ workflowId: 'w1' }, OTHER, ORG)).toEqual({ error: 'Forbidden', status: 403 });
    });

    it('returns 404 for a missing workflow', async () => {
      selectResults.push([]);
      expect(await checkRunTargetAccess({ workflowId: 'w1' }, OWNER, ORG)).toMatchObject({ status: 404 });
    });

    it('allows a session collaborator on the session owner\'s role when the session is bound to the workflow', async () => {
      selectResults.push([{ id: 'w1' }], [{ userId: OWNER, workflowId: 'w1' }], [{ invitedBy: OWNER }]);
      getWorkflowRole.mockImplementation(async (_w: string, user: string) => (user === OWNER ? 'viewer' : null));
      expect(await checkRunTargetAccess({ workflowId: 'w1', sessionId: 's1' }, OTHER, ORG)).toBeNull();
      expect(getWorkflowRole).toHaveBeenCalledWith('w1', OWNER, ORG);
    });

    it('forbids the owner of a bound session once the app no longer gives them a role (made private)', async () => {
      // Regression: a bound session used to skip the workflow rules, so a
      // former viewer kept running a private app's agent from their old session.
      selectResults.push([{ id: 'w1' }], [{ userId: OTHER, workflowId: 'w1' }]);
      getWorkflowRole.mockResolvedValue(null);
      expect(await checkRunTargetAccess({ workflowId: 'w1', sessionId: 's1' }, OTHER, ORG)).toEqual({
        error: 'Forbidden',
        status: 403,
      });
    });

    it('forbids a collaborator on a bound session once the session owner has no role', async () => {
      selectResults.push([{ id: 'w1' }], [{ userId: OWNER, workflowId: 'w1' }], [{ invitedBy: OWNER }]);
      getWorkflowRole.mockResolvedValue(null);
      expect(await checkRunTargetAccess({ workflowId: 'w1', sessionId: 's1' }, OTHER, ORG)).toEqual({
        error: 'Forbidden',
        status: 403,
      });
      expect(getWorkflowRole).toHaveBeenCalledWith('w1', OWNER, ORG);
    });

    it('returns 404 for a missing workflow even with a session bound to it', async () => {
      selectResults.push([]);
      expect(await checkRunTargetAccess({ workflowId: 'w1', sessionId: 's1' }, OTHER, ORG)).toMatchObject({ status: 404 });
    });

    it.each([
      ['an org-wide editor ("Everyone in <org>"), who has no member row', []],
      ['a user auto-joined to a public session, whose row has no inviter', [{ invitedBy: null }]],
    ])('forbids %s, even when the session owner has a role', async (_who, memberRows) => {
      selectResults.push([{ id: 'w1' }], [{ userId: OWNER, workflowId: 'w1' }], memberRows);
      getWorkflowRole.mockImplementation(async (_w: string, user: string) => (user === OWNER ? 'editor' : null));
      expect(await checkRunTargetAccess({ workflowId: 'w1', sessionId: 's1' }, OTHER, ORG)).toEqual({ error: 'Forbidden', status: 403 });
    });

    it('applies the workflow rules when the session is bound to a different workflow', async () => {
      // The session owner has a role and the caller was invited, so only the
      // bound-workflow comparison can refuse this.
      selectResults.push([{ id: 'w1' }], [{ userId: OWNER, workflowId: 'w2' }], [{ invitedBy: OWNER }]);
      getWorkflowRole.mockImplementation(async (_w: string, user: string) => (user === OWNER ? 'editor' : null));
      expect(await checkRunTargetAccess({ workflowId: 'w1', sessionId: 's1' }, OTHER, ORG)).toEqual({
        error: 'Forbidden',
        status: 403,
      });
    });
  });

  describe('paper', () => {
    const paper = { userId: OWNER, viewAccess: 'org', editAccess: 'private', sessionId: 's1' };

    it('allows an editor of the paper in its own session', async () => {
      selectResults.push([paper], [{ role: 'editor', invitedBy: OWNER }]);
      expect(await checkRunTargetAccess({ paperId: 'p1', sessionId: 's1' }, OTHER, ORG)).toBeNull();
    });

    // Builds without the isPaperSession guard still auto-join posters as editors, with no inviter.
    it('forbids an editor row nobody invited (an auto-join)', async () => {
      selectResults.push([paper], [{ role: 'editor', invitedBy: null }]);
      expect(await checkRunTargetAccess({ paperId: 'p1', sessionId: 's1' }, OTHER, ORG)).toEqual({ error: 'Forbidden', status: 403 });
    });

    it('forbids an org member who can only view it', async () => {
      selectResults.push([paper], []);
      expect(await checkRunTargetAccess({ paperId: 'p1', sessionId: 's1' }, OTHER, ORG)).toEqual({ error: 'Forbidden', status: 403 });
    });

    it('forbids a paper run from another session', async () => {
      selectResults.push([paper]);
      expect(await checkRunTargetAccess({ paperId: 'p1', sessionId: 's2' }, OWNER, ORG)).toEqual({ error: 'Forbidden', status: 403 });
    });

    // Without paperId the chat route would auto-join the member to the
    // org-viewable session as an editor, which makes them a paper editor.
    it('checks a post to a paper\'s session that leaves out paperId', async () => {
      selectResults.push([paper], []);
      expect(await checkRunTargetAccess({ sessionId: 's1' }, OTHER, ORG)).toEqual({ error: 'Forbidden', status: 403 });
    });

    it('leaves a session that is no paper\'s alone', async () => {
      expect(await checkRunTargetAccess({ sessionId: 's9' }, OTHER, ORG)).toBeNull();
    });
  });
});
