import { beforeEach, describe, expect, it, vi } from 'vitest';

/**
 * updateAppFiles' optimistic check: a Code-tab write carries the stored
 * contents it started from (`base`) and must not land over a newer version.
 * The DB is mocked: the caller is an owner and the row holds `stored`.
 */

let stored: Record<string, string> = {};
const updates: unknown[] = [];

const tx = {
  select: () => ({ from: () => ({ where: () => ({ for: async () => [{ appFiles: stored }] }) }) }),
  update: () => ({ set: (values: unknown) => ({ where: async () => updates.push(values) }) }),
};

vi.mock('@/lib/db', () => ({
  db: {
    // getWorkflowRole's lookup: the caller owns the workflow.
    select: () => ({
      from: () => ({
        leftJoin: () => ({
          leftJoin: () => ({ where: async () => [{ id: 'w1', role: 'owner', email: 'owner@example.com' }] }),
        }),
      }),
    }),
    transaction: async (fn: (t: typeof tx) => unknown) => fn(tx),
  },
}));

vi.mock('@/lib/auth/config', () => ({ getAllowedEmailDomains: async () => ['example.com'] }));

const { updateAppFiles, AppFileConflictError } = await import('./workflow-app');

beforeEach(() => {
  stored = { 'src/App.tsx': 'v1' };
  updates.length = 0;
});

describe('updateAppFiles base check', () => {
  it('writes when base matches the stored file', async () => {
    await updateAppFiles('w1', 'u1', 'org1', [{ path: 'src/App.tsx', contents: 'mine', base: 'v1' }]);
    expect(updates).toHaveLength(1);
  });

  it('refuses a write whose base is stale, naming the path', async () => {
    stored = { 'src/App.tsx': 'v2 from the builder' };
    const err = await updateAppFiles('w1', 'u1', 'org1', [{ path: 'src/App.tsx', contents: 'mine', base: 'v1' }]).catch((e) => e);
    expect(err).toBeInstanceOf(AppFileConflictError);
    expect(err.paths).toEqual(['src/App.tsx']);
    expect(updates).toHaveLength(0);
  });

  it('treats a null base as "file did not exist"', async () => {
    await updateAppFiles('w1', 'u1', 'org1', [{ path: 'src/New.tsx', contents: 'x', base: null }]);
    expect(updates).toHaveLength(1);
    const err = await updateAppFiles('w1', 'u1', 'org1', [{ path: 'src/App.tsx', contents: 'x', base: null }]).catch((e) => e);
    expect(err).toBeInstanceOf(AppFileConflictError);
  });

  it('lets base-less writes (the builder) always land', async () => {
    stored = { 'src/App.tsx': 'anything' };
    await updateAppFiles('w1', 'u1', 'org1', [{ path: 'src/App.tsx', contents: 'builder' }]);
    expect(updates).toHaveLength(1);
  });
});
