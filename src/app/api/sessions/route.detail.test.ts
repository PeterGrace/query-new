import { describe, expect, it, vi } from 'vitest';
import { NextRequest } from 'next/server';
import { sessions, messages, artifacts } from '@/lib/db/schema';

const queries: { table?: unknown; limit?: number; offset?: number; order?: unknown[] }[] = [];
function select() {
  const q: (typeof queries)[number] = {};
  queries.push(q);
  const proxy: unknown = new Proxy(() => {}, { get(_target, prop) {
    if (prop === 'then') return (resolve: (value: unknown) => void) => resolve(
      q.table === sessions ? [{ id: 's1', userId: 'u1' }] :
      q.table === messages && q.limit !== 1 ? [
        { message: { id: 'new', role: 'user', content: 'new' } },
        { message: { id: 'old', role: 'user', content: 'old' } },
      ] : [],
    );
    return (...args: unknown[]) => {
      if (prop === 'from') q.table = args[0];
      if (prop === 'limit') q.limit = args[0] as number;
      if (prop === 'offset') q.offset = args[0] as number;
      if (prop === 'orderBy') q.order = args;
      return proxy;
    };
  } });
  return proxy;
}
vi.mock('@/lib/db', () => ({ db: { select } }));
vi.mock('@/lib/db/helpers', () => ({ getAuthenticatedUser: async () => ({ id: 'u1' }) }));
vi.mock('@/lib/orgs/context', () => ({ resolveOrgId: async () => 'org-a' }));
vi.mock('@/lib/sessions/access', () => ({ getSessionAccess: async () => ({ canView: true, role: 'owner' }), canDownloadQueries: () => true }));
vi.mock('@/lib/labels/queries', () => ({ getSessionLabels: async () => [] }));
const { GET } = await import('./route');

describe('session detail cardinality', () => {
  it('limits both database reads, orders by time alone, and returns the page chronologically', async () => {
    const res = await GET(new NextRequest('http://localhost/api/sessions?id=s1&offset=500&artifactOffset=1000'));
    expect(res.status).toBe(200);
    const body = await res.json();
    expect(body.messages.map((m: { id: string }) => m.id)).toEqual(['old', 'new']);
    expect(queries.find((q) => q.table === messages && q.limit !== 1)).toMatchObject({ limit: 500, offset: 500 });
    expect(queries.find((q) => q.table === artifacts)).toMatchObject({ limit: 500, offset: 1000 });
    expect(queries.find((q) => q.table === messages && q.limit !== 1)?.order).toHaveLength(1);
    expect(queries.find((q) => q.table === messages && q.limit === 1)).toBeDefined();
    expect(body.pagination).toEqual({ nextOffset: null, nextArtifactOffset: null });
  });
});
