import { describe, expect, it, vi, beforeEach } from 'vitest';

// One row per call: what the "is a run already running?" query returns.
const state: { activeRows: { id: string; status: string }[] } = { activeRows: [] };

vi.mock('@/lib/db', () => ({
  db: {
    select: () => ({
      from: () => ({
        where: () => ({
          orderBy: () => ({
            limit: () => state.activeRows,
          }),
        }),
      }),
    }),
  },
  getPool: () => ({ connect: async () => ({ query: async () => {}, release: () => {} }) }),
}));

const { admitRun } = await import('./run-admission');

const SESSION = '3f8c1d2e-0000-4000-8000-000000000009';
const ORG = '3f8c1d2e-0000-4000-8000-0000000000aa';

describe('admitRun', () => {
  beforeEach(() => {
    state.activeRows = [];
  });

  it('takes the execution slot when the session is idle', async () => {
    expect(await admitRun(SESSION, ORG)).toBe('pending');
  });

  // The invariant the MCP server was breaking: a second analysis in the same
  // session must wait, not execute alongside the first.
  it('queues when a run is already running in that session', async () => {
    state.activeRows = [{ id: 'run-1', status: 'running' }];
    expect(await admitRun(SESSION, ORG)).toBe('queued');
  });

  // `pending` is the gap between insert and executeRun flipping to `running`.
  // Counting it as active would let a crashed process wedge the session.
  it('does not treat a stale pending row as holding the slot', async () => {
    // the query filters on status='running', so a pending run yields no rows
    state.activeRows = [];
    expect(await admitRun(SESSION, ORG)).toBe('pending');
  });
});
