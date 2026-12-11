import { beforeEach, describe, expect, it, vi } from 'vitest';
import { NextRequest } from 'next/server';

/**
 * The routes that act on a paper's backing session through the real session
 * access rules (getSessionAccess → decidePaperAccess), over a DB mocked at the
 * row level: each select resolves to the next queued rows, or []. The session
 * row carries its paper's columns (the left join). A private paper's session
 * stays closed to a member row nobody invited (auto-joined by an older build)
 * and to a non-member under sessionsDefaultVisibility 'org'.
 */

const selects: unknown[][] = [];
const writes: string[] = [];
function chain(kind: string): unknown {
  const proxy: unknown = new Proxy(() => {}, {
    get(_t, prop) {
      if (prop === 'then') {
        return (resolve: (v: unknown) => void) => {
          if (kind !== 'select') writes.push(kind);
          resolve(kind === 'select' ? (selects.shift() ?? []) : []);
        };
      }
      return () => proxy;
    },
  });
  return proxy;
}
vi.mock('@/lib/db', () => ({
  db: { select: () => chain('select'), insert: () => chain('insert'), update: () => chain('update'), delete: () => chain('delete') },
  getPool: () => ({}),
}));
vi.mock('@/lib/db/helpers', () => ({ getAuthenticatedUser: vi.fn(async () => ({ id: 'u', email: 'u@example.com' })) }));
vi.mock('@/lib/orgs/context', () => ({ resolveOrgId: vi.fn(async () => 'org-1') }));
// Every signed-in user may view an ordinary session: it must not open a paper's.
const getOrgSection = vi.fn(async () => ({ settings: { sessionsDefaultVisibility: 'org' } }));
vi.mock('@/lib/org-config/current', () => ({ getOrgSection }));
vi.mock('@/lib/labels/queries', () => ({
  getSessionLabels: vi.fn(async () => []),
  getLabelsForSessions: vi.fn(async () => new Map()),
  canEditSessionLabels: vi.fn(async () => false),
  parseLabelFilter: vi.fn(() => null),
  sessionHasAllLabels: vi.fn(),
  sessionMatchesLabelName: vi.fn(),
}));
const resolveWarehouse = vi.fn();
vi.mock('@/lib/warehouse/adapters/snowflake/resolve', () => ({ resolveWarehouse }));
const executeQuerySnowflake = vi.fn();
vi.mock('@/lib/agent/tools/snowflake', async (importOriginal) => ({
  ...(await importOriginal<typeof import('@/lib/agent/tools/snowflake')>()),
  executeQuerySnowflake,
}));

const sessionsRoute = await import('./route');
const messagesRoute = await import('@/app/api/messages/route');
const artifactQueryRoute = await import('./[id]/artifacts/[artifactId]/query/route');
const membersRoute = await import('./[id]/members/route');

// The paper went private, and sharing synced its session's flags.
const SESSION = { id: 's1', userId: 'owner', title: 'Paper: P', viewAccess: 'private', editAccess: 'private' };
const ACCESS_ROW = { ...SESSION, paperUserId: 'owner', paperViewAccess: 'private', paperEditAccess: 'private' };

const getSession = () => {
  selects.unshift([SESSION]);
  return sessionsRoute.GET(new NextRequest('http://localhost/api/sessions?id=s1'));
};
const deleteMessage = () => {
  selects.unshift([{ id: 'm1', sessionId: 's1' }]);
  return messagesRoute.DELETE(new NextRequest('http://localhost/api/messages?id=m1', { method: 'DELETE' }));
};
const runArtifactQuery = (sql: string) =>
  artifactQueryRoute.POST(
    new NextRequest('http://localhost/api/sessions/s1/artifacts/a1/query', {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ sql }),
    }),
    { params: Promise.resolve({ id: 's1', artifactId: 'a1' }) },
  );

const ARTIFACT = { id: 'a1', sessionId: 's1', type: 'chart', query: 'SELECT 1', data: {}, queryParams: null, connectionId: null };

beforeEach(() => {
  selects.length = 0;
  writes.length = 0;
  getOrgSection.mockClear();
  executeQuerySnowflake.mockReset();
  resolveWarehouse.mockReset();
});

describe("a private paper's session", () => {
  describe('refuses an uninvited editor row (auto-joined by an older build)', () => {
    beforeEach(() => {
      selects.push([ACCESS_ROW], [{ role: 'editor', invitedBy: null }]);
    });

    it('GET /api/sessions?id= 404s', async () => {
      expect((await getSession()).status).toBe(404);
    });

    it('DELETE /api/messages 403s and deletes nothing', async () => {
      expect((await deleteMessage()).status).toBe(403);
      expect(writes).toEqual([]);
    });

    it('POST /api/sessions/[id]/artifacts/[artifactId]/query 404s and runs nothing', async () => {
      selects.push([ARTIFACT]);
      expect((await runArtifactQuery('SELECT 2')).status).toBe(404);
      expect(resolveWarehouse).not.toHaveBeenCalled();
      expect(executeQuerySnowflake).not.toHaveBeenCalled();
    });
  });

  // Viewing only: the write routes need a role, which the default never gives.
  it("GET /api/sessions?id= 404s for a non-member under sessionsDefaultVisibility 'org'", async () => {
    selects.push([ACCESS_ROW], []);
    expect((await getSession()).status).toBe(404);
    expect(getOrgSection).not.toHaveBeenCalled();
  });

  describe('lets an invited editor in', () => {
    beforeEach(() => {
      selects.push([ACCESS_ROW], [{ role: 'editor', invitedBy: 'owner' }]);
    });

    it('GET /api/sessions?id=', async () => {
      const res = await getSession();
      expect(res.status).toBe(200);
      expect(await res.json()).toMatchObject({ canEdit: true });
    });

    it('DELETE /api/messages', async () => {
      expect((await deleteMessage()).status).toBe(200);
      expect(writes).toContain('delete');
    });

    it('POST /api/sessions/[id]/artifacts/[artifactId]/query passes the access check', async () => {
      // Past access: the empty SQL is the first thing refused.
      expect((await runArtifactQuery('')).status).toBe(400);
    });

    // A row an older build auto-joined grants nothing on a paper: it isn't shown as a collaborator.
    it('GET /api/sessions/[id]/members lists only the rows someone invited', async () => {
      selects.push(
        [
          { id: 'm0', userId: 'owner', email: 'owner@example.com', role: 'owner', invitedBy: null },
          { id: 'm1', userId: 'u', email: 'u@example.com', role: 'editor', invitedBy: 'owner' },
          { id: 'm2', userId: 'auto', email: 'auto@example.com', role: 'editor', invitedBy: null },
        ],
        [{ id: 'p1' }],
      );
      const res = await membersRoute.GET(new NextRequest('http://localhost/api/sessions/s1/members'), { params: Promise.resolve({ id: 's1' }) });
      expect(res.status).toBe(200);
      expect((await res.json()).members.map((m: { email: string }) => m.email)).toEqual(['owner@example.com', 'u@example.com']);
    });
  });

  it("PATCH /api/sessions/[id]/members 404s an uninvited row of a paper's session, and changes nothing", async () => {
    const OWNER_ROW = { ...ACCESS_ROW, userId: 'u', paperUserId: 'u' };
    selects.push([OWNER_ROW], [{ role: 'editor', invitedBy: null }], [{ id: 'p1' }]);
    const res = await membersRoute.PATCH(
      new NextRequest('http://localhost/api/sessions/s1/members', { method: 'PATCH', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify({ userId: 'auto', role: 'viewer' }) }),
      { params: Promise.resolve({ id: 's1' }) },
    );
    expect(res.status).toBe(404);
    expect(writes).toEqual([]);
  });
});
