import { beforeEach, describe, expect, it, vi } from 'vitest';
import { NextRequest } from 'next/server';

/**
 * Who may read and change a paper's labels: GET for whoever may view it in its
 * org (loadOwnOrgPaper: a public-link reader from outside gets a 404, as for a
 * missing paper); POST and DELETE for its editors only. Each change nudges open
 * tabs to re-read the paper. The DB is mocked: inserts and deletes are recorded.
 */

const USER = { id: 'u', email: 'u@example.com' };
const ORG_ID = 'org-1';
const PAPER_ID = '11111111-1111-4111-8111-111111111111';
const LABEL_ID = '33333333-3333-4333-8333-333333333333';
const LABELS = [{ id: LABEL_ID, name: 'Board' }];

const writes: ('insert' | 'delete')[] = [];
function chain(result: () => unknown): unknown {
  const proxy: unknown = new Proxy(() => {}, {
    get(_t, prop) {
      if (prop === 'then') return (resolve: (v: unknown) => void) => resolve(result());
      return () => proxy;
    },
  });
  return proxy;
}
vi.mock('@/lib/db', () => ({
  db: {
    insert: () => (writes.push('insert'), chain(() => [])),
    delete: () => (writes.push('delete'), chain(() => [])),
  },
}));
const currentUser = vi.hoisted(() => ({ value: null as { id: string; email: string } | null }));
vi.mock('@/lib/db/helpers', () => ({ getAuthenticatedUser: async () => currentUser.value }));
vi.mock('@/lib/orgs/context', () => ({ resolveOrgId: vi.fn(async () => ORG_ID) }));
const loaded = vi.hoisted(() => ({ value: null as null | { paper: { id: string }; access: { canEdit: boolean }; foreign: false } }));
const loadOwnOrgPaper = vi.hoisted(() => vi.fn(async () => loaded.value));
vi.mock('@/lib/paper/access', () => ({ loadOwnOrgPaper }));
const notifyPaper = vi.hoisted(() => vi.fn(async () => {}));
vi.mock('@/lib/paper/sync', () => ({ notifyPaper }));
const getPaperLabels = vi.hoisted(() => vi.fn<(id: string) => Promise<unknown>>());
vi.mock('@/lib/labels/queries', async (importOriginal) => ({
  ...(await importOriginal<typeof import('@/lib/labels/queries')>()),
  getPaperLabels,
}));
vi.mock('@/lib/labels/attach', () => ({
  checkLabelLimit: () => null,
  resolveLabelForAttach: async () => ({ label: { id: LABEL_ID } }),
}));

const { GET, POST, DELETE } = await import('./route');

const LABELS_URL = `http://localhost/api/papers/${PAPER_ID}/labels`;
const params = () => ({ params: Promise.resolve({ id: PAPER_ID }) });
const get = () => GET(new NextRequest(LABELS_URL), params());
const post = () => POST(new NextRequest(LABELS_URL, { method: 'POST', body: JSON.stringify({ labelId: LABEL_ID }) }), params());
const del = (labelId = LABEL_ID) => DELETE(new NextRequest(`${LABELS_URL}?labelId=${labelId}`, { method: 'DELETE' }), params());
const paper = (canEdit: boolean) => {
  loaded.value = { paper: { id: PAPER_ID }, access: { canEdit }, foreign: false };
};

beforeEach(() => {
  writes.length = 0;
  loaded.value = null;
  currentUser.value = USER;
  loadOwnOrgPaper.mockClear();
  notifyPaper.mockClear();
  getPaperLabels.mockReset().mockResolvedValue(LABELS);
});

describe('GET /api/papers/[id]/labels', () => {
  it('needs a signed-in user', async () => {
    currentUser.value = null;
    expect((await get()).status).toBe(401);
  });

  it("answers 404 for a paper the reader can't open in their org, public or not", async () => {
    const res = await get();
    expect(res.status).toBe(404);
    expect(loadOwnOrgPaper).toHaveBeenCalledWith(PAPER_ID, USER, ORG_ID);
    expect(getPaperLabels).not.toHaveBeenCalled();
  });

  it('gives a viewer the labels', async () => {
    paper(false);
    const res = await get();
    expect(res.status).toBe(200);
    expect(await res.json()).toEqual({ labels: LABELS });
  });
});

describe('POST /api/papers/[id]/labels', () => {
  it('refuses a viewer, writing nothing', async () => {
    paper(false);
    expect((await post()).status).toBe(403);
    expect(writes).toEqual([]);
    expect(notifyPaper).not.toHaveBeenCalled();
  });

  it('answers 404 for a missing paper', async () => {
    expect((await post()).status).toBe(404);
    expect(writes).toEqual([]);
  });

  it("attaches for an editor and nudges the paper's open tabs", async () => {
    paper(true);
    const res = await post();
    expect(res.status).toBe(201);
    expect(writes).toEqual(['insert']);
    expect(notifyPaper).toHaveBeenCalledWith({ paperId: PAPER_ID, kind: 'meta' });
    expect(await res.json()).toEqual({ labels: LABELS });
  });
});

describe('DELETE /api/papers/[id]/labels', () => {
  it('refuses a viewer, writing nothing', async () => {
    paper(false);
    expect((await del()).status).toBe(403);
    expect(writes).toEqual([]);
  });

  it('refuses a labelId that is not a uuid, before it reaches Postgres', async () => {
    paper(true);
    expect((await del('nope')).status).toBe(400);
    expect(writes).toEqual([]);
  });

  it("detaches for an editor and nudges the paper's open tabs", async () => {
    paper(true);
    expect((await del()).status).toBe(200);
    expect(writes).toEqual(['delete']);
    expect(notifyPaper).toHaveBeenCalledWith({ paperId: PAPER_ID, kind: 'meta' });
  });
});
