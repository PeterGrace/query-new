import { beforeEach, describe, expect, it, vi } from 'vitest';
import { NextRequest } from 'next/server';

/** /api/papers/[id]/versions: the history list reads no content, and saves are bounded. */

const PAPER_ID = '11111111-1111-4111-8111-111111111111';
const USER = { id: '33333333-3333-4333-8333-333333333333', email: 'editor@example.com' };

const h = vi.hoisted(() => ({
  selected: [] as Array<Record<string, unknown>>,
  rows: [] as unknown[],
  content: null as unknown,
  saveVersionIfChanged: vi.fn(),
}));
vi.mock('@/lib/db', () => {
  const chain = { from: () => chain, leftJoin: () => chain, where: () => chain, orderBy: () => chain, limit: async () => h.rows };
  return {
    db: {
      select: (fields: Record<string, unknown>) => {
        h.selected.push(fields);
        return chain;
      },
    },
  };
});
vi.mock('@/lib/db/helpers', () => ({ getAuthenticatedUser: vi.fn(async () => USER) }));
vi.mock('@/lib/orgs/context', () => ({ resolveOrgId: vi.fn(async () => 'org') }));
vi.mock('@/lib/paper/access', () => ({ loadOwnOrgPaper: vi.fn(async () => ({ paper: { id: PAPER_ID, orgId: 'org' }, access: { canEdit: true } })) }));
vi.mock('@/lib/paper/sync', () => ({ readPaperJSON: vi.fn(async () => h.content), saveVersionIfChanged: h.saveVersionIfChanged }));

const { GET, POST } = await import('./route');
const { versionBytes } = await import('@/lib/paper/sync-rate');

const params = { params: Promise.resolve({ id: PAPER_ID }) };
const post = (label?: string) =>
  POST(new NextRequest(`https://q.example/api/papers/${PAPER_ID}/versions`, { method: 'POST', body: JSON.stringify({ label }), headers: { 'Content-Type': 'application/json' } }), params);

beforeEach(() => {
  h.selected = [];
  versionBytes.reset();
  h.saveVersionIfChanged.mockReset();
  h.saveVersionIfChanged.mockResolvedValue({ id: 'v2', created: true });
  h.content = { type: 'doc', content: [{ type: 'paragraph', content: [{ type: 'text', text: 'x'.repeat(1024 * 1024) }] }] };
});

describe('GET /api/papers/[id]/versions', () => {
  it("counts each version's words in Postgres instead of reading its text", async () => {
    h.rows = [{ id: 'v1', versionNumber: 1, authorKind: 'user', authorEmail: 'a@b.c', label: null, createdAt: new Date(0), words: 42 }];
    const res = await GET(new NextRequest(`https://q.example/api/papers/${PAPER_ID}/versions`), params);
    expect(Object.keys(h.selected[0])).not.toContain('contentText');
    expect(Object.keys(h.selected[0])).not.toContain('content');
    expect((await res.json()).versions[0]).toMatchObject({ id: 'v1', words: 42 });
  });
});

describe('POST /api/papers/[id]/versions', () => {
  it('saves a version, and says so when nothing changed since the last', async () => {
    const created = await post('Q3');
    expect(created.status).toBe(201);
    expect(h.saveVersionIfChanged).toHaveBeenCalledWith(expect.objectContaining({ paperId: PAPER_ID, label: 'Q3', content: h.content }));
    h.saveVersionIfChanged.mockResolvedValue({ id: 'v2', created: false });
    const same = await post();
    expect(same.status).toBe(200);
    expect(await same.json()).toEqual({ id: 'v2', unchanged: true });
  });

  it('429s with Retry-After past the hourly budget, saving nothing', async () => {
    // 1 MB a save: 250 fit the hour.
    for (let i = 0; i < 249; i++) expect((await post()).status).toBe(201);
    const refused = await post();
    expect(refused.status).toBe(429);
    expect(Number(refused.headers.get('Retry-After'))).toBeGreaterThan(0);
    expect(h.saveVersionIfChanged).toHaveBeenCalledTimes(249);
  });
});
