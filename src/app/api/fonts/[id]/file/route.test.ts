import { beforeEach, describe, expect, it, vi } from 'vitest';
import { NextRequest } from 'next/server';

let fileName = 'Font.ttf';
vi.mock('@/lib/db', () => ({
  db: {
    select: () => ({ from: () => ({ where: () => ({ limit: async () => [{
      fileName, mediaType: 'font/ttf', data: Buffer.from('font'),
    }] }) }) }),
  },
}));
vi.mock('@/lib/db/helpers', () => ({ getAuthenticatedUser: vi.fn(async () => ({ id: 'u', email: 'u@example.com' })) }));
vi.mock('@/lib/orgs/context', () => ({ resolveOrgId: vi.fn(async () => '66666666-6666-4666-8666-666666666666') }));

const { GET } = await import('./route');
const { getAuthenticatedUser } = await import('@/lib/db/helpers');
const get = () => GET(new NextRequest('https://query.example/api/fonts/f/file'), {
  params: Promise.resolve({ id: '11111111-1111-4111-8111-111111111111' }),
});

beforeEach(() => {
  fileName = 'Font.ttf';
  vi.clearAllMocks();
});

describe('font file Content-Disposition', () => {
  it.each(['Font.ttf', '日本語 😀.woff2', 'Café.ttf', 'a"; x=y\\z\r\n.ttf', "a'b(c)*%.ttf", '', '\ud800.ttf'])('safely encodes %j', async (name) => {
    fileName = name;
    const res = await get();
    expect(res.status).toBe(200);
    const disposition = res.headers.get('Content-Disposition')!;
    expect(disposition).toMatch(/^inline; filename="[a-zA-Z0-9._ -]+"; filename\*=UTF-8''[a-zA-Z0-9!#$&+.^_`|~%\-]*$/);
    const encoded = disposition.split("filename*=UTF-8''")[1];
    expect(decodeURIComponent(encoded)).toBe(Buffer.from(name).toString('utf8'));
    expect(res.headers.get('Content-Type')).toBe('font/ttf');
    expect(res.headers.get('X-Content-Type-Options')).toBe('nosniff');
    expect(res.headers.get('Cache-Control')).toBe('private, max-age=31536000, immutable');
    expect(await res.text()).toBe('font');
  });

  it('still requires authentication', async () => {
    vi.mocked(getAuthenticatedUser).mockResolvedValueOnce(null);
    expect((await get()).status).toBe(401);
  });
});
