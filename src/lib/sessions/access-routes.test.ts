import { beforeEach, describe, expect, it, vi } from 'vitest';
import { NextRequest } from 'next/server';
import { SINGLE_ORG_ID } from '@/lib/db/schema';
import type { SessionAccess } from './access';

/**
 * The session read routes open a session only when getSessionAccess says
 * canView (its rule is in access.test.ts), and no longer let every signed-in
 * user in. The DB is mocked: each select resolves to the next queued rows, or [].
 */

const selectResults: unknown[][] = [];
function chain(): unknown {
  const proxy: unknown = new Proxy(() => {}, {
    get(_t, prop) {
      if (prop === 'then') return (resolve: (v: unknown) => void) => resolve(selectResults.shift() ?? []);
      return () => proxy;
    },
  });
  return proxy;
}

// Every DB call in order, to prove a denied fork reads and writes nothing.
const dbCalls: string[] = [];
vi.mock('@/lib/db', () => ({
  db: {
    select: () => {
      dbCalls.push('select');
      return chain();
    },
    insert: () => {
      dbCalls.push('insert');
      return chain();
    },
    delete: () => {
      dbCalls.push('delete');
      return chain();
    },
  },
}));
vi.mock('@/lib/db/helpers', () => ({ getAuthenticatedUser: vi.fn(async () => ({ id: 'u', email: 'u@example.com' })) }));
const getSessionAccess = vi.fn<() => Promise<SessionAccess | null>>();
vi.mock('@/lib/sessions/access', async (importOriginal) => ({
  ...(await importOriginal<typeof import('@/lib/sessions/access')>()),
  getSessionAccess,
}));
vi.mock('@/lib/labels/queries', () => ({
  getSessionLabels: vi.fn(async () => []),
  getLabelsForSessions: vi.fn(async () => new Map()),
  canEditSessionLabels: vi.fn(async () => false),
  parseLabelFilter: vi.fn(() => null),
  sessionHasAllLabels: vi.fn(),
  sessionMatchesLabelName: vi.fn(),
}));
vi.mock('@/lib/db/pg-notify', () => ({ subscribeToSessionEvents: vi.fn(() => () => {}) }));
vi.mock('@/lib/sessions/presence', () => ({ onPresenceChange: vi.fn(() => () => {}) }));

const sessionsRoute = await import('@/app/api/sessions/route');
const streamRoute = await import('@/app/api/sessions/[id]/stream/route');
const queueRoute = await import('@/app/api/sessions/[id]/queue/route');
const membersRoute = await import('@/app/api/sessions/[id]/members/route');
const labelsRoute = await import('@/app/api/sessions/[id]/labels/route');

const access = (over: Partial<SessionAccess>): SessionAccess => ({
  ownerId: 'owner',
  viewAccess: 'private',
  editAccess: 'private',
  title: 'T',
  role: null,
  canView: false,
  ...over,
});

const req = (url: string) => new NextRequest(`http://localhost${url}`);
const params = { params: Promise.resolve({ id: 's1' }) };

const routes = [
  [
    'GET /api/sessions?id=',
    () => {
      selectResults.push([{ id: 's1', userId: 'owner', title: 'T', viewAccess: 'private', editAccess: 'private' }]);
      return sessionsRoute.GET(req('/api/sessions?id=s1'));
    },
  ],
  ['GET /api/sessions/[id]/stream', () => streamRoute.GET(req('/api/sessions/s1/stream'), params)],
  ['GET /api/sessions/[id]/queue', () => queueRoute.GET(req('/api/sessions/s1/queue'), params)],
  ['GET /api/sessions/[id]/members', () => membersRoute.GET(req('/api/sessions/s1/members'), params)],
  ['GET /api/sessions/[id]/labels', () => labelsRoute.GET(req('/api/sessions/s1/labels'), params)],
] as const;

beforeEach(() => {
  selectResults.length = 0;
  dbCalls.length = 0;
  getSessionAccess.mockReset();
});

describe('session read routes', () => {
  it.each(routes)('%s: 404 when the user may not view it', async (_name, call) => {
    getSessionAccess.mockResolvedValue(access({ canView: false }));
    const res = await call();
    expect(res.status).toBe(404);
    expect(getSessionAccess).toHaveBeenCalledWith('s1', 'u', SINGLE_ORG_ID);
  });

  it.each(routes.filter(([name]) => !name.includes('stream')))(
    '%s: 200 for a non-member who may view it (sessionsDefaultVisibility org)',
    async (_name, call) => {
      getSessionAccess.mockResolvedValue(access({ canView: true }));
      expect((await call()).status).toBe(200);
    },
  );

  // The SQL editor's button follows canDownload; POST /api/download/query
  // refuses a viewer-without-grant.
  it('GET /api/sessions?id= tells a viewer-without-grant they may not download', async () => {
    getSessionAccess.mockResolvedValue(access({ canView: true }));
    selectResults.push([{ id: 's1', userId: 'owner', title: 'T', viewAccess: 'private', editAccess: 'private' }]);
    const res = await sessionsRoute.GET(req('/api/sessions?id=s1'));
    expect(await res.json()).toMatchObject({ canEdit: false, canDownload: false });
  });

  it('GET /api/sessions?id= tells a viewer member they may download', async () => {
    getSessionAccess.mockResolvedValue(access({ role: 'viewer', canView: true }));
    selectResults.push([{ id: 's1', userId: 'owner', title: 'T', viewAccess: 'private', editAccess: 'private' }]);
    const res = await sessionsRoute.GET(req('/api/sessions?id=s1'));
    expect(await res.json()).toMatchObject({ canEdit: false, canDownload: true });
  });

  it('members lists a viewer-without-grant as a viewer', async () => {
    getSessionAccess.mockResolvedValue(access({ canView: true }));
    const res = await membersRoute.GET(req('/api/sessions/s1/members'), params);
    expect(await res.json()).toMatchObject({ orgCanEdit: false, members: [] });
  });

  describe('POST /api/sessions fork', () => {
    const SOURCE_ID = '33333333-3333-4333-8333-333333333333';
    const fork = () =>
      sessionsRoute.POST(
        new NextRequest('http://localhost/api/sessions', {
          method: 'POST',
          body: JSON.stringify({ forkFromSessionId: SOURCE_ID }),
        }),
      );

    it('404s and copies nothing when the user may not view the source', async () => {
      getSessionAccess.mockResolvedValue(access({ canView: false }));
      const res = await fork();
      expect(res.status).toBe(404);
      expect(getSessionAccess).toHaveBeenCalledWith(SOURCE_ID, 'u', SINGLE_ORG_ID);
      // No messages or artifacts read, no session or copies written.
      expect(dbCalls).toEqual([]);
    });

    it('404s for a missing source', async () => {
      getSessionAccess.mockResolvedValue(null);
      expect((await fork()).status).toBe(404);
      expect(dbCalls).toEqual([]);
    });

    it('copies the source for a user who may view it', async () => {
      getSessionAccess.mockResolvedValue(access({ canView: true }));
      selectResults.push(
        [{ id: 'm1', role: 'user', content: 'hi', metadata: null, createdByUserId: 'owner' }],
        [],
        [{ id: 's2', userId: 'u', title: 'T (forked)', createdAt: new Date(), updatedAt: new Date() }],
      );
      const res = await fork();
      expect(res.status).toBe(201);
      // Messages and artifacts are read before anything is written.
      expect(dbCalls).toEqual(['select', 'select', 'insert', 'insert']);
    });
  });

  it('the stream opens for a viewer-without-grant', async () => {
    getSessionAccess.mockResolvedValue(access({ canView: true }));
    const res = await streamRoute.GET(req('/api/sessions/s1/stream'), params);
    expect(res.status).toBe(200);
    await res.body?.cancel();
  });
});
