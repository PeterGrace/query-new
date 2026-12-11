import { NextRequest, NextResponse } from 'next/server';
import { beforeEach, describe, expect, it, vi } from 'vitest';

const admin = vi.hoisted(() => ({ value: null as unknown }));
vi.mock('@/lib/auth/require-admin', () => ({ requireAdmin: async () => admin.value }));
vi.mock('@/lib/orgs/deletion', async (importOriginal) => ({
  OrgDeletionError: (await importOriginal<typeof import('@/lib/orgs/deletion')>()).OrgDeletionError,
  requestOrgDeletion: vi.fn(),
}));

const { POST } = await import('./route');
const deletion = await import('@/lib/orgs/deletion');

const post = (body: unknown) =>
  POST(new NextRequest('http://localhost/api/admin/org-deletion', { method: 'POST', body: typeof body === 'string' ? body : JSON.stringify(body) }));

beforeEach(() => {
  vi.mocked(deletion.requestOrgDeletion).mockReset();
  admin.value = { email: 'owner@acme.com', profileId: 'p-1', orgId: 'org-a' };
});

describe('POST /api/admin/org-deletion', () => {
  it("returns requireAdmin's refusal, deleting nothing", async () => {
    admin.value = NextResponse.json({ error: 'Forbidden' }, { status: 403 });
    expect((await post({ confirmSlug: 'acme' })).status).toBe(403);
    expect(deletion.requestOrgDeletion).not.toHaveBeenCalled();
  });

  it('refuses a body without the typed slug, or with anything else', async () => {
    expect((await post('nope')).status).toBe(400);
    expect((await post({})).status).toBe(400);
    expect((await post({ confirmSlug: 'acme', orgId: 'org-b' })).status).toBe(400);
    expect(deletion.requestOrgDeletion).not.toHaveBeenCalled();
  });

  it("deletes the org the admin acts in, never one named in the body, and says when it's purged", async () => {
    vi.mocked(deletion.requestOrgDeletion).mockResolvedValue({ deletedAt: new Date('2026-11-16T00:00:00Z'), purgeAfter: new Date('2026-12-16T00:00:00Z') });
    const res = await post({ confirmSlug: 'acme' });
    expect(res.status).toBe(200);
    expect(await res.json()).toEqual({ deletedAt: '2026-11-16T00:00:00.000Z', purgeAfter: '2026-12-16T00:00:00.000Z' });
    expect(deletion.requestOrgDeletion).toHaveBeenCalledWith({ orgId: 'org-a', actorEmail: 'owner@acme.com', confirmSlug: 'acme' });
  });

  it("answers a refusal with its status and message", async () => {
    vi.mocked(deletion.requestOrgDeletion).mockRejectedValue(new deletion.OrgDeletionError('Only an owner can delete the organization', 403));
    const res = await post({ confirmSlug: 'acme' });
    expect(res.status).toBe(403);
    expect(await res.json()).toEqual({ error: 'Only an owner can delete the organization' });
  });
});
