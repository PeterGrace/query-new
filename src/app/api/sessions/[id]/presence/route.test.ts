import { beforeEach, describe, expect, it, vi } from 'vitest';
import { NextRequest } from 'next/server';

/**
 * /api/sessions/[id]/presence: only a signed-in user who may view the session
 * is recorded or told who else is there, in their own org. The presence module
 * is stubbed; its cross-replica behaviour is in src/lib/sessions/presence.test.ts.
 */

const user = vi.hoisted(() => ({ current: { id: 'u1', email: 'u1@example.com' } as { id: string; email: string } | null }));
vi.mock('@/lib/db/helpers', () => ({ getAuthenticatedUser: vi.fn(async () => user.current) }));
vi.mock('@/lib/orgs/context', () => ({ resolveOrgId: vi.fn(async () => 'org-a') }));
const getSessionAccess = vi.hoisted(() => vi.fn());
vi.mock('@/lib/sessions/access', () => ({ getSessionAccess }));
const presence = vi.hoisted(() => ({
  recordPresence: vi.fn(async () => {}),
  removePresence: vi.fn(async () => {}),
  listViewers: vi.fn(async () => [{ id: 'u2', email: 'u2@example.com' }]),
}));
vi.mock('@/lib/sessions/presence', () => presence);

const { POST, DELETE } = await import('./route');

const CLIENT = '6f1c2b8e-0a4d-4b7e-9c3f-2d1e5a6b7c8d';
const SID = '0b7e4c2a-9d1f-4e3b-8a6c-5f2d1e0c9b8a';
const params = { params: Promise.resolve({ id: SID }) };
const req = (method: string, clientId: string | null = CLIENT) =>
  new NextRequest(`http://localhost/api/sessions/${SID}/presence${clientId === null ? '' : `?clientId=${clientId}`}`, { method });

beforeEach(() => {
  user.current = { id: 'u1', email: 'u1@example.com' };
  getSessionAccess.mockReset();
  presence.recordPresence.mockClear();
  presence.removePresence.mockClear();
  presence.listViewers.mockClear();
});

describe('POST /api/sessions/[id]/presence', () => {
  it('401s a signed-out (share-link) visitor and records nothing', async () => {
    user.current = null;
    expect((await POST(req('POST'), params)).status).toBe(401);
    expect(presence.recordPresence).not.toHaveBeenCalled();
  });

  it('404s someone who may not view the session, recording and revealing nothing', async () => {
    getSessionAccess.mockResolvedValue({ canView: false, role: null });
    const res = await POST(req('POST'), params);
    expect(res.status).toBe(404);
    expect(getSessionAccess).toHaveBeenCalledWith(SID, 'u1', 'org-a');
    expect(presence.recordPresence).not.toHaveBeenCalled();
    expect(presence.listViewers).not.toHaveBeenCalled();
  });

  it("404s a session in another org (access is null there)", async () => {
    getSessionAccess.mockResolvedValue(null);
    expect((await POST(req('POST'), params)).status).toBe(404);
    expect(presence.recordPresence).not.toHaveBeenCalled();
  });

  it('404s a session id that is not a UUID without looking it up', async () => {
    const res = await POST(req('POST'), { params: Promise.resolve({ id: 'not-a-session' }) });
    expect(res.status).toBe(404);
    expect(getSessionAccess).not.toHaveBeenCalled();
    expect(presence.recordPresence).not.toHaveBeenCalled();
  });

  it('400s a missing or malformed client id', async () => {
    getSessionAccess.mockResolvedValue({ canView: true, role: 'viewer' });
    expect((await POST(req('POST', null), params)).status).toBe(400);
    expect((await POST(req('POST', 'x'), params)).status).toBe(400);
    expect(presence.recordPresence).not.toHaveBeenCalled();
  });

  it('records the tab in the caller\'s org and returns everyone else', async () => {
    getSessionAccess.mockResolvedValue({ canView: true, role: null });
    const res = await POST(req('POST'), params);
    expect(res.status).toBe(200);
    expect(presence.recordPresence).toHaveBeenCalledWith({ orgId: 'org-a', sessionId: SID, userId: 'u1', clientId: CLIENT });
    expect(presence.listViewers).toHaveBeenCalledWith({ orgId: 'org-a', sessionId: SID }, 'u1');
    expect(await res.json()).toEqual({ viewers: [{ id: 'u2', email: 'u2@example.com' }] });
  });
});

describe('DELETE /api/sessions/[id]/presence', () => {
  it('401s a signed-out visitor', async () => {
    user.current = null;
    expect((await DELETE(req('DELETE'), params)).status).toBe(401);
    expect(presence.removePresence).not.toHaveBeenCalled();
  });

  it("removes the caller's own tab, even once they may no longer view the session", async () => {
    getSessionAccess.mockResolvedValue({ canView: false, role: null });
    expect((await DELETE(req('DELETE'), params)).status).toBe(200);
    expect(presence.removePresence).toHaveBeenCalledWith({ orgId: 'org-a', sessionId: SID, userId: 'u1', clientId: CLIENT });
  });

  it('400s a malformed client id', async () => {
    expect((await DELETE(req('DELETE', 'x'), params)).status).toBe(400);
  });

  it('404s a session id that is not a UUID, broadcasting nothing', async () => {
    const res = await DELETE(req('DELETE'), { params: Promise.resolve({ id: 'x'.repeat(9000) }) });
    expect(res.status).toBe(404);
    expect(presence.removePresence).not.toHaveBeenCalled();
  });
});
