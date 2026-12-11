import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { PgDialect } from 'drizzle-orm/pg-core';
import type { SQL } from 'drizzle-orm';
import { queuedQuery } from '@/lib/db/__fixtures__/queued-query';
import type { SessionAccess } from './access';

/**
 * canViewCommentTarget: a comment or reaction target is as private as the
 * session its message or artifact belongs to. The DB is mocked: each select
 * resolves to the next queued rows, or [], and every WHERE is recorded so the
 * share-link conditions that reach Postgres can be pinned.
 */

const SHARE_ID = '55555555-5555-4555-8555-555555555555';
const ORG_ID = '66666666-6666-4666-8666-666666666666';
const selectResults: unknown[][] = [];
const wheres: SQL[] = [];
const joins: SQL[] = [];
vi.mock('@/lib/db', () => ({
  db: { select: () => queuedQuery(selectResults, (cond) => wheres.push(cond), (cond) => joins.push(cond)) },
}));
const getSessionAccess = vi.fn<(sessionId: string, userId: string, orgId: string) => Promise<SessionAccess | null>>();
vi.mock('./access', () => ({ getSessionAccess }));

const { canViewCommentTarget } = await import('./comment-target');

const access = (canView: boolean) => ({ canView }) as SessionAccess;

/** The share-link lookup is the last WHERE recorded. */
const shareLinkQuery = () => new PgDialect().sqlToQuery(wheres[wheres.length - 1]);

beforeEach(() => {
  selectResults.length = 0;
  wheres.length = 0;
  joins.length = 0;
  getSessionAccess.mockReset();
});

afterEach(() => {
  vi.useRealTimers();
});

describe('canViewCommentTarget', () => {
  it('allows a message in a session the user can view in their org', async () => {
    selectResults.push([{ sessionId: 's1' }]);
    getSessionAccess.mockResolvedValue(access(true));
    expect(await canViewCommentTarget({ messageId: 'm' }, 'u', ORG_ID)).toBe(true);
    expect(getSessionAccess).toHaveBeenCalledWith('s1', 'u', ORG_ID);
  });

  it("refuses another user's private session when the presented share link is not live for it", async () => {
    selectResults.push([{ sessionId: 's1' }], []);
    getSessionAccess.mockResolvedValue(access(false));
    expect(await canViewCommentTarget({ artifactId: 'a', shareId: SHARE_ID }, 'u', ORG_ID)).toBe(false);
  });

  it('allows a private session to a caller presenting its live share link (the /share page panels)', async () => {
    selectResults.push([{ sessionId: 's1' }], [{ id: SHARE_ID }]);
    getSessionAccess.mockResolvedValue(access(false));
    expect(await canViewCommentTarget({ messageId: 'm', shareId: SHARE_ID }, 'u', ORG_ID)).toBe(true);
    expect(shareLinkQuery().params).toEqual(expect.arrayContaining([SHARE_ID, 's1']));
  });

  it('refuses a private session with a live share link the caller did not present', async () => {
    selectResults.push([{ sessionId: 's1' }], [{ id: SHARE_ID }]);
    getSessionAccess.mockResolvedValue(access(false));
    expect(await canViewCommentTarget({ messageId: 'm' }, 'u', ORG_ID)).toBe(false);
  });

  it('requires an active creator who still owns the session, including legacy links', async () => {
    selectResults.push([{ sessionId: 's1' }], []);
    getSessionAccess.mockResolvedValue(access(false));
    expect(await canViewCommentTarget({ messageId: 'm', shareId: SHARE_ID }, 'u', ORG_ID)).toBe(false);
    const sql = shareLinkQuery().sql;
    expect(sql).toContain('"app"."profiles"."disabled_at" is null');
    expect(sql).toContain('"app"."profiles"."removed_at" is null');
    expect(sql).toContain('"app"."sessions"."user_id" = "app"."share_links"."created_by"');
    expect(joins.map((j) => new PgDialect().sqlToQuery(j).sql)).toContain('"app"."profiles"."id" = "app"."share_links"."created_by"');
  });

  it('only counts an active share link', async () => {
    selectResults.push([{ sessionId: 's1' }], [{ id: SHARE_ID }]);
    getSessionAccess.mockResolvedValue(access(false));
    await canViewCommentTarget({ artifactId: 'a', shareId: SHARE_ID }, 'u', ORG_ID);
    const q = shareLinkQuery();
    expect(q.sql).toMatch(/"is_active" = \$(\d+)/);
    expect(q.params[Number(q.sql.match(/"is_active" = \$(\d+)/)![1]) - 1]).toBe(true);
  });

  it('only counts an unexpired share link', async () => {
    const now = new Date('2026-01-02T03:04:05Z');
    vi.useFakeTimers({ now, toFake: ['Date'] });
    selectResults.push([{ sessionId: 's1' }], [{ id: SHARE_ID }]);
    getSessionAccess.mockResolvedValue(access(false));
    await canViewCommentTarget({ artifactId: 'a', shareId: SHARE_ID }, 'u', ORG_ID);
    const q = shareLinkQuery();
    expect(q.sql).toMatch(/"expires_at" is null or [^)]*"expires_at" > \$\d+\)/);
    const n = Number(q.sql.match(/"expires_at" > \$(\d+)/)![1]);
    expect(q.params[n - 1]).toEqual(now.toISOString());
  });

  it('only counts a share link of an active org', async () => {
    selectResults.push([{ sessionId: 's1' }], [{ id: SHARE_ID }]);
    getSessionAccess.mockResolvedValue(access(false));
    await canViewCommentTarget({ artifactId: 'a', shareId: SHARE_ID }, 'u', ORG_ID);
    expect(shareLinkQuery().sql).toContain(
      `exists (select 1 from "app"."organizations" where "app"."organizations"."id" = "app"."sessions"."org_id" and "app"."organizations"."status" = 'active')`,
    );
  });

  it("takes the org from the link's own session", async () => {
    selectResults.push([{ sessionId: 's1' }], [{ id: SHARE_ID }]);
    getSessionAccess.mockResolvedValue(access(false));
    await canViewCommentTarget({ artifactId: 'a', shareId: SHARE_ID }, 'u', ORG_ID);
    expect(joins.map((j) => new PgDialect().sqlToQuery(j).sql)).toEqual(expect.arrayContaining([
      `"app"."sessions"."id" = "app"."share_links"."session_id"`,
    ]));
  });

  it.each([
    ['a non-UUID string', 'not-a-uuid'],
    ['a one-element array', [SHARE_ID]],
  ])('ignores a shareId that is %s, without looking it up', async (_name, shareId) => {
    selectResults.push([{ sessionId: 's1' }], [{ id: SHARE_ID }]);
    getSessionAccess.mockResolvedValue(access(false));
    expect(await canViewCommentTarget({ messageId: 'm', shareId }, 'u', ORG_ID)).toBe(false);
    expect(wheres).toHaveLength(1);
  });

  it('refuses an id that matches no message or artifact', async () => {
    selectResults.push([]);
    expect(await canViewCommentTarget({ messageId: 'missing' }, 'u', ORG_ID)).toBe(false);
  });

  it('refuses a target with no id', async () => {
    expect(await canViewCommentTarget({}, 'u', ORG_ID)).toBe(false);
  });

  it('checks both ids when both are given', async () => {
    selectResults.push([{ sessionId: 'mine' }], [{ sessionId: 'theirs' }], []);
    getSessionAccess.mockImplementation(async (sessionId) => access(sessionId === 'mine'));
    expect(await canViewCommentTarget({ artifactId: 'a', messageId: 'm' }, 'u', ORG_ID)).toBe(false);
  });
});
