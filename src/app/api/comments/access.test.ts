import { beforeEach, describe, expect, it, vi } from 'vitest';
import { NextRequest } from 'next/server';
import { queuedQuery } from '@/lib/db/__fixtures__/queued-query';

/**
 * GET/POST /api/comments and /api/reactions refuse targets in sessions the
 * caller can't view (canViewCommentTarget, comment-target.test.ts), before any
 * read or write. The DB is mocked: each query (select, insert, update or
 * delete) resolves to the next queued rows, or [], and every call is recorded.
 */

const queryResults: unknown[][] = [];
const dbCalls: string[] = [];
vi.mock('@/lib/db', () => {
  const db = {
    select: () => (dbCalls.push('select'), queuedQuery(queryResults)),
    insert: () => (dbCalls.push('insert'), queuedQuery(queryResults)),
    delete: () => (dbCalls.push('delete'), queuedQuery(queryResults)),
    update: () => (dbCalls.push('update'), queuedQuery(queryResults)),
    // Runs the callback on the same mock, so its queries are queued and recorded too.
    transaction: async (fn: (tx: unknown) => Promise<unknown>) => fn(db),
  };
  return { db };
});
vi.mock('@/lib/db/helpers', () => ({ getAuthenticatedUser: vi.fn(async () => ({ id: 'u', email: 'u@example.com' })) }));
const ORG_ID = '66666666-6666-4666-8666-666666666666';
vi.mock('@/lib/orgs/context', () => ({ resolveOrgId: vi.fn(async () => ORG_ID) }));
const canViewCommentTarget = vi.fn<() => Promise<boolean>>();
vi.mock('@/lib/sessions/comment-target', () => ({ canViewCommentTarget }));
vi.mock('@/lib/comments/notify-mentions', () => ({ notifyCommentMentions: vi.fn(async () => {}) }));

const comments = await import('./route');
const reactions = await import('@/app/api/reactions/route');

const get = (path: string) => new NextRequest(`http://localhost${path}`);
const post = (path: string, body: unknown, method = 'POST') =>
  new NextRequest(`http://localhost${path}`, { method, body: JSON.stringify(body) });
const SHARE_ID = '55555555-5555-4555-8555-555555555555';

beforeEach(() => {
  queryResults.length = 0;
  dbCalls.length = 0;
  canViewCommentTarget.mockReset();
});

describe('comments and reactions on a session the caller cannot view', () => {
  it.each([
    ['GET /api/comments', () => comments.GET(get('/api/comments?messageId=m'))],
    ['POST /api/comments', () => comments.POST(post('/api/comments', { messageId: 'm', content: 'hi' }))],
    ['GET /api/reactions', () => reactions.GET(get('/api/reactions?artifactId=a'))],
    ['POST /api/reactions', () => reactions.POST(post('/api/reactions', { artifactId: 'a', emoji: '👍' }))],
  ])('%s answers 404 and touches nothing', async (_name, call) => {
    canViewCommentTarget.mockResolvedValue(false);
    const res = await call();
    expect(res.status).toBe(404);
    expect(dbCalls).toEqual([]);
  });
});

describe('comments on a session the caller can view', () => {
  it('GET /api/comments lists them', async () => {
    canViewCommentTarget.mockResolvedValue(true);
    queryResults.push([]);
    const res = await comments.GET(get('/api/comments?messageId=m'));
    expect(res.status).toBe(200);
    expect(await res.json()).toEqual({ comments: [] });
  });
});

describe('editing or deleting your own comment', () => {
  it('PATCH answers 404 and writes nothing once the author can no longer view the session', async () => {
    canViewCommentTarget.mockResolvedValue(false);
    queryResults.push([{ artifactId: null, messageId: 'm' }], [{ id: 'c' }]);
    const res = await comments.PATCH(post('/api/comments', { commentId: 'c', content: 'edited' }, 'PATCH'));
    expect(res.status).toBe(404);
    expect(dbCalls).not.toContain('update');
    expect(canViewCommentTarget).toHaveBeenCalledWith({ artifactId: null, messageId: 'm', shareId: undefined }, 'u', ORG_ID);
  });

  it('DELETE answers 404 and deletes nothing once the author can no longer view the session', async () => {
    canViewCommentTarget.mockResolvedValue(false);
    queryResults.push([{ artifactId: 'a', messageId: null }], [{ id: 'c' }]);
    const res = await comments.DELETE(new NextRequest('http://localhost/api/comments?id=c', { method: 'DELETE' }));
    expect(res.status).toBe(404);
    expect(dbCalls).not.toContain('delete');
    expect(canViewCommentTarget).toHaveBeenCalledWith({ artifactId: 'a', messageId: null, shareId: null }, 'u', ORG_ID);
  });

  it('PATCH still edits while the author can view the session', async () => {
    canViewCommentTarget.mockResolvedValue(true);
    queryResults.push(
      [{ artifactId: null, messageId: 'm' }],
      [{ content: 'before', parentId: null, resolvedAt: null }],
      [{ id: 'c', messageId: 'm', userId: 'u', content: 'edited' }],
    );
    const res = await comments.PATCH(post('/api/comments', { commentId: 'c', content: 'edited' }, 'PATCH'));
    expect(res.status).toBe(200);
    expect(dbCalls).toContain('update');
  });
});

describe('share link forwarding', () => {
  it('GET /api/comments passes the shareId param to the access check', async () => {
    canViewCommentTarget.mockResolvedValue(false);
    await comments.GET(get(`/api/comments?messageId=m&shareId=${SHARE_ID}`));
    expect(canViewCommentTarget).toHaveBeenCalledWith(expect.objectContaining({ shareId: SHARE_ID }), 'u', ORG_ID);
  });

  it('POST /api/comments passes the body shareId to the access check', async () => {
    canViewCommentTarget.mockResolvedValue(false);
    await comments.POST(post('/api/comments', { messageId: 'm', content: 'hi', shareId: SHARE_ID }));
    expect(canViewCommentTarget).toHaveBeenCalledWith(expect.objectContaining({ shareId: SHARE_ID }), 'u', ORG_ID);
  });

  it('GET /api/reactions passes the shareId param to the access check', async () => {
    canViewCommentTarget.mockResolvedValue(false);
    await reactions.GET(get(`/api/reactions?artifactId=a&shareId=${SHARE_ID}`));
    expect(canViewCommentTarget).toHaveBeenCalledWith(expect.objectContaining({ shareId: SHARE_ID }), 'u', ORG_ID);
  });

  it('POST /api/reactions passes the body shareId to the access check', async () => {
    canViewCommentTarget.mockResolvedValue(false);
    await reactions.POST(post('/api/reactions', { artifactId: 'a', emoji: '👍', shareId: SHARE_ID }));
    expect(canViewCommentTarget).toHaveBeenCalledWith(expect.objectContaining({ shareId: SHARE_ID }), 'u', ORG_ID);
  });

  it('PATCH /api/comments passes the body shareId to the access check', async () => {
    canViewCommentTarget.mockResolvedValue(false);
    queryResults.push([{ artifactId: 'a', messageId: null }]);
    await comments.PATCH(post('/api/comments', { commentId: 'c', content: 'edited', shareId: SHARE_ID }, 'PATCH'));
    expect(canViewCommentTarget).toHaveBeenCalledWith(expect.objectContaining({ shareId: SHARE_ID }), 'u', ORG_ID);
  });

  it('DELETE /api/comments passes the shareId param to the access check', async () => {
    canViewCommentTarget.mockResolvedValue(false);
    queryResults.push([{ artifactId: 'a', messageId: null }]);
    await comments.DELETE(new NextRequest(`http://localhost/api/comments?id=c&shareId=${SHARE_ID}`, { method: 'DELETE' }));
    expect(canViewCommentTarget).toHaveBeenCalledWith(expect.objectContaining({ shareId: SHARE_ID }), 'u', ORG_ID);
  });
});

describe('POST /api/comments reply', () => {
  it('refuses a parent comment that belongs to another target', async () => {
    canViewCommentTarget.mockResolvedValue(true);
    queryResults.push([{ parentId: null, artifactId: null, messageId: 'other-message' }]);
    const res = await comments.POST(post('/api/comments', { messageId: 'm', content: 'hi', parentId: 'p' }));
    expect(res.status).toBe(404);
    expect(dbCalls).not.toContain('insert');
  });

  it('accepts a top-level parent on the same target', async () => {
    canViewCommentTarget.mockResolvedValue(true);
    queryResults.push(
      [{ parentId: null, artifactId: null, messageId: 'm' }],
      [{ id: 'c', artifactId: null, messageId: 'm', userId: 'u', parentId: 'p', content: 'hi' }],
      [{ email: 'u@example.com' }],
    );
    const res = await comments.POST(post('/api/comments', { messageId: 'm', content: 'hi', parentId: 'p' }));
    expect(res.status).toBe(201);
  });
});
