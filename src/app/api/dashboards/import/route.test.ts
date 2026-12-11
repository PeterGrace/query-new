import { describe, expect, it, vi } from 'vitest';
import { NextRequest } from 'next/server';

vi.mock('@/lib/db/helpers', () => ({ getAuthenticatedUser: async () => ({ id: 'u1' }) }));
vi.mock('@/lib/orgs/context', () => ({ resolveOrgId: async () => 'org-a' }));
vi.mock('@/lib/db', () => ({ db: {} }));
const listPortableConnections = vi.fn();
vi.mock('@/lib/warehouse/connections', () => ({ listPortableConnections }));
const { POST } = await import('./route');

describe('dashboard import body cap', () => {
  it('cancels a lying-length stream before decoding, parsing or connection work', async () => {
    let cancelled = false;
    const chunk = new Uint8Array(1024 * 1024);
    const request = new NextRequest('http://localhost/api/dashboards/import', {
      method: 'POST', headers: { 'content-length': '1' },
      body: new ReadableStream({ pull: (c) => c.enqueue(chunk), cancel: () => { cancelled = true; } }),
      duplex: 'half',
    } as ConstructorParameters<typeof NextRequest>[1]);
    const whole = vi.spyOn(request, 'text').mockRejectedValue(new Error('whole body read'));
    expect((await POST(request)).status).toBe(413);
    expect(cancelled).toBe(true);
    expect(whole).not.toHaveBeenCalled();
    expect(listPortableConnections).not.toHaveBeenCalled();
  });
  it('still returns 400 for an invalid small manifest', async () => {
    expect((await POST(new NextRequest('http://localhost/api/dashboards/import', { method: 'POST', body: '{}' }))).status).toBe(400);
  });
});
