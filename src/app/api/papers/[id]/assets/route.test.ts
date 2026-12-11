import { describe, expect, it, vi } from 'vitest';
import { NextRequest } from 'next/server';

/** POST an image to a paper whose images are at their budget: 413 with the reason. */

const PAPER_ID = '11111111-1111-4111-8111-111111111111';

vi.mock('@/lib/db', () => ({ db: {} }));
vi.mock('@/lib/db/helpers', () => ({ getAuthenticatedUser: vi.fn(async () => ({ id: 'u1', email: 'e@acme.com' })) }));
vi.mock('@/lib/orgs/context', () => ({ resolveOrgId: async () => 'org1' }));
const recordAuditEventBestEffort = vi.hoisted(() => vi.fn(async () => {}));
vi.mock('@/lib/audit', () => ({ recordAuditEventBestEffort }));
vi.mock('@/lib/paper/access', () => ({ loadOwnOrgPaper: vi.fn(async () => ({ paper: { id: PAPER_ID }, access: { canEdit: true }, foreign: false })) }));
vi.mock('@/lib/paper/assets', async (importOriginal) => {
  const actual = await importOriginal<typeof import('@/lib/paper/assets')>();
  return { ...actual, savePaperAsset: vi.fn(async () => { throw new actual.PaperAssetsFullError(); }) };
});

const { POST } = await import('./route');

describe('POST /api/papers/[id]/assets', () => {
  it("refuses with 413 once the paper's images are at their budget", async () => {
    const form = new FormData();
    form.set('file', new File([new Uint8Array([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a, 0])], 'a.png'));
    const req = new Request(`http://localhost/api/papers/${PAPER_ID}/assets`, { method: 'POST', body: form });
    const res = await POST(new NextRequest(req), { params: Promise.resolve({ id: PAPER_ID }) });
    expect(res.status).toBe(413);
    expect((await res.json()).error).toMatch(/100 MB limit/);
    expect(recordAuditEventBestEffort).not.toHaveBeenCalled();
  });
});
