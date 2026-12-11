import { beforeEach, describe, expect, it, vi } from 'vitest';
import { NextRequest } from 'next/server';
import { PgDialect } from 'drizzle-orm/pg-core';
import type { SQL } from 'drizzle-orm';
import type { SessionAccess } from '@/lib/sessions/access';
import { SINGLE_ORG_ID } from '@/lib/db/schema';

/**
 * /api/comments. DELETE: only the comment's author may delete it; its WHERE
 * clause is rendered to SQL so the test pins the condition that reaches
 * Postgres. POST and PATCH hand the saved comment to notifyCommentMentions
 * (tested in src/lib/comments/notify-mentions.test.ts); GET and POST say per
 * thread whether the caller may resolve it, and can_edit marks the caller's
 * own comments by profile id; neither POST nor PATCH accepts a reply or edit
 * in a resolved thread. The DB is mocked: each select
 * resolves to the next queued rows, or [], and insert/update to `written`;
 * a transaction runs its callback on the same mock and records the select
 * and update builder methods it calls in `txSelectCalls` / `txUpdateCalls`.
 * The session check is covered in access.test.ts and allowed here; PATCH and
 * DELETE first read the caller's own comment for it (OWN_COMMENT).
 */

const USER_ID = '33333333-3333-4333-8333-333333333333';
const COMMENT_ID = '44444444-4444-4444-8444-444444444444';
const USER = { id: USER_ID, email: 'test@example.com' };

const selectResults: unknown[][] = [];
let written: unknown[] = [];
const deleteWheres: SQL[] = [];
let deletedRows: unknown[] = [];
const txSelectCalls: Array<[string, unknown[]]> = [];
const txUpdateCalls: Array<[string, unknown[]]> = [];
/**
 * A query builder whose every method chains and which resolves to `result()`
 * when awaited; each method call is appended to `calls` when given.
 */
function chain(result: () => unknown, calls?: Array<[string, unknown[]]>): unknown {
  const proxy: unknown = new Proxy(() => {}, {
    get(_t, prop) {
      if (prop === 'then') return (resolve: (v: unknown) => void) => resolve(result());
      return (...args: unknown[]) => {
        calls?.push([String(prop), args]);
        return proxy;
      };
    },
  });
  return proxy;
}

vi.mock('@/lib/db', () => {
  const tx = {
    select: () => chain(() => selectResults.shift() ?? [], txSelectCalls),
    insert: () => chain(() => written),
    update: () => chain(() => written, txUpdateCalls),
  };
  return {
    db: {
      select: () => chain(() => selectResults.shift() ?? []),
      insert: () => chain(() => written),
      update: () => chain(() => written),
      delete: () => ({
        where: (cond: SQL) => {
          deleteWheres.push(cond);
          return { returning: async () => deletedRows };
        },
      }),
      transaction: async (fn: (t: typeof tx) => Promise<unknown>) => fn(tx),
    },
  };
});

vi.mock('@/lib/db/helpers', () => ({ getAuthenticatedUser: vi.fn(async () => USER) }));
const notifyCommentMentions = vi.fn(async () => {});
vi.mock('@/lib/comments/notify-mentions', () => ({ notifyCommentMentions }));
const getSessionAccess = vi.fn<() => Promise<SessionAccess | null>>();
vi.mock('@/lib/sessions/access', () => ({ getSessionAccess }));
vi.mock('@/lib/comments/target', () => ({ commentSessionId: async () => 's1' }));
vi.mock('@/lib/orgs/context', () => ({ resolveOrgId: vi.fn(async () => SINGLE_ORG_ID) }));
vi.mock('@/lib/sessions/comment-target', () => ({ canViewCommentTarget: async () => true }));

const { GET, POST, PATCH, DELETE } = await import('./route');

const NOW = new Date('2026-03-04T05:06:07Z');
const row = (over: Record<string, unknown> = {}) => ({
  id: 'c1', artifactId: 'a1', messageId: null, userId: USER.id, parentId: null, content: 'hi',
  resolvedAt: null, resolvedBy: null, createdAt: NOW, updatedAt: NOW, ...over,
});
const OWN_COMMENT = [{ artifactId: 'a1', messageId: null }];
// Sent to a trusted preview host: mention links must point back at it, not at production.
const PREVIEW_HOST = 'pr-1.preview.example';
vi.stubEnv('TRUSTED_APP_HOSTS', '*.preview.example');
const send = (method: string, body: unknown) =>
  new NextRequest('http://localhost/api/comments', { method, body: JSON.stringify(body), headers: { host: PREVIEW_HOST } });
const del = (id: string) => new NextRequest(`http://localhost/api/comments?id=${id}`, { method: 'DELETE' });
const OTHER_ID = '55555555-5555-4555-8555-555555555555';
const PROFILES = [{ id: USER.id, email: USER.email }, { id: OTHER_ID, email: 'sam@example.com' }];

async function list() {
  const res = await GET(new NextRequest('http://localhost/api/comments?artifactId=a1'));
  return (await res.json()).comments as { id: string; can_edit: boolean; replies: { id: string; can_edit: boolean }[] }[];
}

beforeEach(() => {
  selectResults.length = 0;
  written = [];
  deleteWheres.length = 0;
  deletedRows = [];
  txSelectCalls.length = 0;
  txUpdateCalls.length = 0;
  notifyCommentMentions.mockClear();
  getSessionAccess.mockReset();
});

describe('DELETE /api/comments', () => {
  it("scopes the delete to the caller's own comments", async () => {
    selectResults.push(OWN_COMMENT);
    deletedRows = [{ id: COMMENT_ID }];
    const res = await DELETE(del(COMMENT_ID));

    expect(res.status).toBe(200);
    const q = new PgDialect().sqlToQuery(deleteWheres[0]);
    expect(q.sql).toContain('"user_id"');
    expect(q.params).toEqual(expect.arrayContaining([COMMENT_ID, USER_ID]));
  });

  it("returns 404 for someone else's comment", async () => {
    selectResults.push(OWN_COMMENT);
    deletedRows = [];
    const res = await DELETE(del(COMMENT_ID));
    expect(res.status).toBe(404);
  });
});

describe('POST /api/comments', () => {
  it('hands the saved comment and its author to the mention notifier', async () => {
    written = [row({ content: '@jane@acme.com look' })];
    selectResults.push([{ email: USER.email }]);
    const res = await POST(send('POST', { artifactId: 'a1', content: '@jane@acme.com look' }));
    expect(res.status).toBe(201);
    expect(notifyCommentMentions).toHaveBeenCalledWith({ comment: written[0], author: USER, orgId: SINGLE_ORG_ID, appUrl: `https://${PREVIEW_HOST}` });
  });

  it('returns the new comment as editable by its author', async () => {
    written = [row({ id: 'new' })];
    selectResults.push([{ email: USER.email }]);
    const res = await POST(send('POST', { artifactId: 'a1', content: 'hi' }));
    expect(res.status).toBe(201);
    expect((await res.json()).comment).toEqual(expect.objectContaining({ id: 'new', can_edit: true }));
  });

  it('lets the author resolve their new thread on a session they can view', async () => {
    getSessionAccess.mockResolvedValue({ canView: true, role: 'viewer' } as SessionAccess);
    written = [row()];
    selectResults.push([{ email: USER.email }]);
    const { comment } = await (await POST(send('POST', { artifactId: 'a1', content: 'hi' }))).json();
    expect(comment.can_resolve).toBe(true);
    expect(getSessionAccess).toHaveBeenCalledWith('s1', USER_ID, SINGLE_ORG_ID);
  });

  it('does not offer resolve on a new thread when the author cannot view the session', async () => {
    getSessionAccess.mockResolvedValue(null);
    written = [row()];
    selectResults.push([{ email: USER.email }]);
    const { comment } = await (await POST(send('POST', { artifactId: 'a1', content: 'hi' }))).json();
    expect(comment.can_resolve).toBe(false);
  });

  it('returns no can_resolve for a reply, which is not a thread', async () => {
    selectResults.push([{ parentId: null, artifactId: 'a1', messageId: null, resolvedAt: null }], [{ email: USER.email }]);
    written = [row({ parentId: 'p1' })];
    const res = await POST(send('POST', { artifactId: 'a1', parentId: 'p1', content: 'hi' }));
    expect(res.status).toBe(201);
    expect((await res.json()).comment).not.toHaveProperty('can_resolve');
  });

  it('refuses a reply to a resolved thread, notifying no one', async () => {
    selectResults.push([{ parentId: null, artifactId: 'a1', messageId: null, resolvedAt: NOW }]);
    const res = await POST(send('POST', { artifactId: 'a1', parentId: 'p1', content: '@jane@acme.com hi' }));
    expect(res.status).toBe(409);
    expect(notifyCommentMentions).not.toHaveBeenCalled();
  });

  it('locks the parent thread while the reply is saved, so a concurrent resolve cannot slip in', async () => {
    selectResults.push([{ parentId: null, artifactId: 'a1', messageId: null, resolvedAt: null }], [{ email: USER.email }]);
    written = [row({ parentId: 'p1' })];
    await POST(send('POST', { artifactId: 'a1', parentId: 'p1', content: 'hi' }));
    expect(txSelectCalls).toContainEqual(['for', ['update']]);
  });
});

describe('PATCH /api/comments', () => {
  it('passes the content before the edit, so only added mentions notify', async () => {
    selectResults.push(OWN_COMMENT, [{ content: '@jane@acme.com', parentId: null }]);
    written = [row({ content: '@jane@acme.com @bob@acme.com' })];
    const res = await PATCH(send('PATCH', { commentId: 'c1', content: '@jane@acme.com @bob@acme.com' }));
    expect(res.status).toBe(200);
    expect(notifyCommentMentions).toHaveBeenCalledWith({ comment: written[0], author: USER, orgId: SINGLE_ORG_ID, previousContent: '@jane@acme.com', appUrl: `https://${PREVIEW_HOST}` });
  });

  it('refuses an edit to a resolved thread, saving and notifying nothing', async () => {
    selectResults.push(OWN_COMMENT, [{ content: 'hi', parentId: null, resolvedAt: NOW }]);
    const res = await PATCH(send('PATCH', { commentId: 'c1', content: '@bob@acme.com' }));
    expect(res.status).toBe(409);
    expect(txUpdateCalls).toEqual([]);
    expect(notifyCommentMentions).not.toHaveBeenCalled();
  });

  it('refuses an edit to a reply in a resolved thread, saving and notifying nothing', async () => {
    selectResults.push(OWN_COMMENT, [{ content: 'hi', parentId: 'p1', resolvedAt: null }], [{ resolvedAt: NOW }]);
    const res = await PATCH(send('PATCH', { commentId: 'c1', content: '@bob@acme.com' }));
    expect(res.status).toBe(409);
    expect(txUpdateCalls).toEqual([]);
    expect(notifyCommentMentions).not.toHaveBeenCalled();
  });

  it('only updates a comment that is not resolved, so a thread resolved after the read is not edited', async () => {
    selectResults.push(OWN_COMMENT, [{ content: 'hi', parentId: null, resolvedAt: null }]);
    written = [row({ content: '@bob@acme.com' })];
    await PATCH(send('PATCH', { commentId: 'c1', content: '@bob@acme.com' }));
    const where = txUpdateCalls.find(([method]) => method === 'where')![1][0] as SQL;
    expect(new PgDialect().sqlToQuery(where).sql).toContain('"resolved_at" is null');
  });

  it('refuses the edit, notifying no one, when the thread was resolved after the read', async () => {
    selectResults.push(OWN_COMMENT, [{ content: 'hi', parentId: null, resolvedAt: null }], [{ id: 'c1' }]);
    written = [];
    const res = await PATCH(send('PATCH', { commentId: 'c1', content: '@bob@acme.com' }));
    expect(res.status).toBe(409);
    expect(notifyCommentMentions).not.toHaveBeenCalled();
  });

  it('answers 404, notifying no one, when the comment was deleted after the read', async () => {
    selectResults.push(OWN_COMMENT, [{ content: 'hi', parentId: null, resolvedAt: null }], []);
    written = [];
    const res = await PATCH(send('PATCH', { commentId: 'c1', content: '@bob@acme.com' }));
    expect(res.status).toBe(404);
    expect(await res.json()).toEqual({ error: 'Comment not found' });
    expect(notifyCommentMentions).not.toHaveBeenCalled();
  });

  it('locks the parent thread while a reply is edited, so a concurrent resolve is seen', async () => {
    selectResults.push(OWN_COMMENT, [{ content: 'hi', parentId: 'p1' }], [{ resolvedAt: null }]);
    written = [row({ parentId: 'p1', content: '@bob@acme.com' })];
    await PATCH(send('PATCH', { commentId: 'c1', content: '@bob@acme.com' }));
    expect(txSelectCalls).toContainEqual(['for', ['update']]);
  });

  it("answers 404 and notifies no one for someone else's comment", async () => {
    selectResults.push(OWN_COMMENT, []);
    const res = await PATCH(send('PATCH', { commentId: 'c1', content: '@bob@acme.com' }));
    expect(res.status).toBe(404);
    expect(notifyCommentMentions).not.toHaveBeenCalled();
  });
});

describe('GET /api/comments', () => {
  it('returns resolution state with the resolver and who may resolve each thread', async () => {
    getSessionAccess.mockResolvedValue({ canView: true, role: 'viewer' } as SessionAccess);
    selectResults.push(
      [row({ id: 'mine' }), row({ id: 'theirs', userId: 'u2', resolvedAt: NOW, resolvedBy: 'u3' })],
      [{ id: USER.id, email: USER.email }, { id: 'u2', email: 'u2@acme.com' }, { id: 'u3', email: 'u3@acme.com' }],
    );
    const res = await GET(new NextRequest('http://localhost/api/comments?artifactId=a1'));
    const { comments } = await res.json();
    expect(comments.map((c: Record<string, unknown>) => [c.id, c.can_resolve, c.resolved_by_email ?? null])).toEqual([
      ['mine', true, null],
      ['theirs', false, 'u3@acme.com'],
    ]);
    expect(comments[1].resolved_at).toBe(NOW.toISOString());
  });

  it("marks the caller's own comment editable", async () => {
    selectResults.push([row({ id: 'mine' })], PROFILES);
    expect((await list())[0].can_edit).toBe(true);
  });

  it("marks someone else's comment not editable", async () => {
    selectResults.push([row({ id: 'theirs', userId: OTHER_ID })], PROFILES);
    expect((await list())[0].can_edit).toBe(false);
  });

  it("marks the caller's reply editable under someone else's thread", async () => {
    selectResults.push([row({ id: 'theirs', userId: OTHER_ID }), row({ id: 'my-reply', parentId: 'theirs' })], PROFILES);
    const [thread] = await list();
    expect(thread.replies).toEqual([expect.objectContaining({ id: 'my-reply', can_edit: true })]);
  });
});
