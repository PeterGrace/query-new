import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { NextRequest } from 'next/server';
import { PgDialect } from 'drizzle-orm/pg-core';
import type { SQL } from 'drizzle-orm';
import type { SessionAccess } from '@/lib/sessions/access';

/**
 * POST/DELETE /api/comments/[id]/resolve: resolving and reopening a thread.
 * The DB is mocked: each select resolves to the next queued rows, or [], and
 * each update records its values and WHERE clause and resolves to
 * `updateResult`.
 */

const USER = { id: 'u1', email: 'u1@acme.com' };
const selectResults: unknown[][] = [];
const updates: Record<string, unknown>[] = [];
const updateWheres: SQL[] = [];
let updateResult: unknown[] = [];
vi.mock('@/lib/db', () => ({
  db: {
    select: () => ({ from: () => ({ where: async () => selectResults.shift() ?? [] }) }),
    update: () => ({
      set: (values: Record<string, unknown>) => {
        updates.push(values);
        return {
          where: (cond: SQL) => {
            updateWheres.push(cond);
            return { returning: async () => updateResult };
          },
        };
      },
    }),
  },
}));
vi.mock('@/lib/db/helpers', () => ({ getAuthenticatedUser: vi.fn(async () => USER) }));
const getSessionAccess = vi.fn<() => Promise<SessionAccess | null>>();
vi.mock('@/lib/sessions/access', () => ({ getSessionAccess }));
vi.mock('@/lib/comments/target', () => ({ commentSessionId: async () => 's1' }));
const ORG_ID = '66666666-6666-4666-8666-666666666666';
vi.mock('@/lib/orgs/context', () => ({ resolveOrgId: vi.fn(async () => ORG_ID) }));

const { POST, DELETE } = await import('./route');

const NOW = new Date('2026-03-04T05:06:07Z');
const ctx = { params: Promise.resolve({ id: 'c1' }) };
const req = (method: string) => new NextRequest('http://localhost/api/comments/c1/resolve', { method });
const thread = (over: Record<string, unknown> = {}) => ({ userId: 'author', parentId: null, artifactId: 'a1', messageId: null, ...over });
const row = (over: Record<string, unknown> = {}) => ({
  id: 'c1', artifactId: 'a1', messageId: null, userId: 'author', parentId: null, content: 'hi',
  resolvedAt: null, resolvedBy: null, createdAt: NOW, updatedAt: NOW, ...over,
});
const access = (role: SessionAccess['role'], canView = true) => ({ role, canView }) as SessionAccess;

beforeEach(() => {
  vi.useFakeTimers({ now: NOW, toFake: ['Date'] });
  selectResults.length = 0;
  updates.length = 0;
  updateWheres.length = 0;
  updateResult = [];
  getSessionAccess.mockReset();
});

afterEach(() => {
  vi.useRealTimers();
});

describe('POST /api/comments/[id]/resolve', () => {
  it('lets an editor resolve, recording who and when', async () => {
    getSessionAccess.mockResolvedValue(access('editor'));
    selectResults.push([thread()], [{ email: USER.email }]);
    updateResult = [row({ resolvedAt: NOW, resolvedBy: USER.id })];
    const res = await POST(req('POST'), ctx);
    expect(res.status).toBe(200);
    expect(getSessionAccess).toHaveBeenCalledWith('s1', USER.id, ORG_ID);
    expect(updates).toEqual([{ resolvedAt: NOW, resolvedBy: USER.id }]);
    const { comment } = await res.json();
    expect(comment).toMatchObject({ resolved_at: NOW.toISOString(), resolved_by: USER.id, resolved_by_email: USER.email });
  });

  it("lets a viewer resolve their own thread", async () => {
    getSessionAccess.mockResolvedValue(access('viewer'));
    selectResults.push([thread({ userId: USER.id })], [{ email: USER.email }]);
    updateResult = [row({ userId: USER.id, resolvedAt: NOW, resolvedBy: USER.id })];
    expect((await POST(req('POST'), ctx)).status).toBe(200);
  });

  it("refuses a viewer resolving someone else's thread", async () => {
    getSessionAccess.mockResolvedValue(access('viewer'));
    selectResults.push([thread()]);
    expect((await POST(req('POST'), ctx)).status).toBe(403);
    expect(updates).toEqual([]);
  });

  it('answers 404 when the caller cannot view the session', async () => {
    getSessionAccess.mockResolvedValue(access(null, false));
    selectResults.push([thread()]);
    expect((await POST(req('POST'), ctx)).status).toBe(404);
    expect(updates).toEqual([]);
  });

  it('answers 404 for an unknown comment', async () => {
    expect((await POST(req('POST'), ctx)).status).toBe(404);
  });

  it('refuses to resolve a reply', async () => {
    getSessionAccess.mockResolvedValue(access('owner'));
    selectResults.push([thread({ parentId: 'p1' })]);
    expect((await POST(req('POST'), ctx)).status).toBe(400);
    expect(updates).toEqual([]);
  });

  it('only updates a thread that is not resolved yet', async () => {
    getSessionAccess.mockResolvedValue(access('owner'));
    selectResults.push([thread()], [{ email: USER.email }]);
    updateResult = [row({ resolvedAt: NOW, resolvedBy: USER.id })];
    await POST(req('POST'), ctx);
    expect(new PgDialect().sqlToQuery(updateWheres[0]).sql).toContain('"resolved_at" is null');
  });

  it('returns the first resolver when the thread was already resolved', async () => {
    const earlier = new Date('2026-03-01T00:00:00Z');
    getSessionAccess.mockResolvedValue(access('owner'));
    selectResults.push([thread()], [row({ resolvedAt: earlier, resolvedBy: 'first' })], [{ email: 'first@acme.com' }]);
    const { comment } = await (await POST(req('POST'), ctx)).json();
    expect(comment).toMatchObject({ resolved_at: earlier.toISOString(), resolved_by: 'first', resolved_by_email: 'first@acme.com' });
  });
});

describe('DELETE /api/comments/[id]/resolve', () => {
  it('reopens a thread, clearing who and when', async () => {
    getSessionAccess.mockResolvedValue(access('owner'));
    selectResults.push([thread()]);
    updateResult = [row()];
    const res = await DELETE(req('DELETE'), ctx);
    expect(res.status).toBe(200);
    expect(updates).toEqual([{ resolvedAt: null, resolvedBy: null }]);
    expect((await res.json()).comment).toMatchObject({ resolved_at: null, resolved_by: null });
  });

  it("refuses a viewer reopening someone else's thread", async () => {
    getSessionAccess.mockResolvedValue(access('viewer'));
    selectResults.push([thread()]);
    expect((await DELETE(req('DELETE'), ctx)).status).toBe(403);
  });
});
