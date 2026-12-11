import { beforeEach, describe, expect, it, vi } from 'vitest';
import { NextRequest } from 'next/server';

/** POST /api/papers/[id]/duplicate: any viewer may copy a paper and its images, so copies are bounded per user. */

const PAPER_ID = '11111111-1111-4111-8111-111111111111';
const USER = { id: '33333333-3333-4333-8333-333333333333', email: 'viewer@example.com' };

const h = vi.hoisted(() => ({ createPaper: vi.fn() }));
vi.mock('@/lib/db/helpers', () => ({ getAuthenticatedUser: vi.fn(async () => USER) }));
vi.mock('@/lib/orgs/context', () => ({ resolveOrgId: vi.fn(async () => 'org') }));
vi.mock('@/lib/paper/access', () => ({ loadOwnOrgPaper: vi.fn(async () => ({ paper: { id: PAPER_ID, orgId: 'org', title: 'Q3' }, access: { canEdit: false } })) }));
vi.mock('@/lib/paper/sync', () => ({ readPaperJSON: vi.fn(async () => ({ type: 'doc', content: [] })) }));
// A paper at its image limit.
vi.mock('@/lib/paper/assets', () => ({ paperAssetBytes: vi.fn(async () => 100 * 1024 * 1024) }));
vi.mock('@/lib/paper/service', () => ({ createPaper: h.createPaper, ownerOf: vi.fn(async () => null), toSummary: (p: { id: string }) => ({ id: p.id }) }));

const { POST } = await import('./route');
const { duplicateBytes } = await import('@/lib/paper/sync-rate');

const duplicate = () => POST(new NextRequest(`https://q.example/api/papers/${PAPER_ID}/duplicate`, { method: 'POST' }), { params: Promise.resolve({ id: PAPER_ID }) });

beforeEach(() => {
  duplicateBytes.reset();
  h.createPaper.mockReset();
  h.createPaper.mockResolvedValue({ id: 'copy' });
});

describe('POST /api/papers/[id]/duplicate', () => {
  it('429s with Retry-After past the hourly budget, copying nothing', async () => {
    // 100 MB of images a copy: four fit the hour (with the content, a fifth doesn't).
    for (let i = 0; i < 4; i++) expect((await duplicate()).status).toBe(201);
    const refused = await duplicate();
    expect(refused.status).toBe(429);
    expect(Number(refused.headers.get('Retry-After'))).toBeGreaterThan(0);
    expect(h.createPaper).toHaveBeenCalledTimes(4);
  });
});
