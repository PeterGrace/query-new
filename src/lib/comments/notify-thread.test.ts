import { beforeEach, describe, expect, it, vi } from 'vitest';
import { getTableName, type Table } from 'drizzle-orm';
import type { SessionAccess } from '@/lib/sessions/access';

/**
 * notifyThreadComment (who hears of a new comment) and sendQueuedThreadDms
 * (the grouped Slack DMs). The DB is mocked per table: a select returns
 * `rows[table]`, inserts are recorded, and the queue's delete (the claim)
 * returns `claimed`.
 */

let rows: Record<string, unknown[]> = {};
let dueGroups: unknown[] = [];
let claimed: unknown[] = [];
const inserts: { table: string; rows: Record<string, unknown>[] }[] = [];
const deletes: string[] = [];
/** The ids of the last `inArray(profiles.id, …)`: a select of profiles with an id returns only those. */
const profileFilter = vi.hoisted(() => ({ ids: null as unknown[] | null }));
vi.mock('drizzle-orm', async (importOriginal) => {
  const actual = await importOriginal<typeof import('drizzle-orm')>();
  return {
    ...actual,
    inArray: ((column: { name?: string; table?: Table }, values: unknown[]) => {
      if (column.name === 'id' && column.table && actual.getTableName(column.table) === 'profiles') profileFilter.ids = values;
      return (actual.inArray as (c: unknown, v: unknown[]) => unknown)(column, values);
    }) as typeof actual.inArray,
  };
});
vi.mock('@/lib/db', () => ({
  db: {
    select: () => ({
      from: (table: Table) => {
        const found = () => (rows[getTableName(table)] ?? []).filter((r) =>
          getTableName(table) !== 'profiles' || !profileFilter.ids || !(r as { id?: string }).id || profileFilter.ids.includes((r as { id: string }).id));
        const chain = {
          where: () => Object.assign(Promise.resolve(found()), { orderBy: async () => found() }),
          leftJoin: () => chain,
          groupBy: () => ({ having: async () => dueGroups }),
        };
        return chain;
      },
    }),
    insert: (table: Table) => ({
      values: (values: Record<string, unknown>[]) => {
        inserts.push({ table: getTableName(table), rows: values });
        return Object.assign(Promise.resolve(), {
          returning: async () => values.map((v, i) => ({ id: `n${i}`, userId: v.userId })),
        });
      },
    }),
    delete: (table: Table) => ({
      where: () => ({
        returning: async () => {
          deletes.push(getTableName(table));
          return claimed;
        },
      }),
    }),
    execute: async () => {},
  },
}));
vi.mock('@/lib/db/org-context', () => ({ runCrossOrg: (_r: string, fn: () => unknown) => fn(), runWithOrg: (_o: string, fn: () => unknown) => fn() }));

const getSessionAccess = vi.fn<(sessionId: string, userId: string, orgId: string) => Promise<SessionAccess | null>>();
vi.mock('@/lib/sessions/access', () => ({ getSessionAccess }));
const commentSessionId = vi.fn(async () => 's1' as string | null);
const commentPath = vi.fn(async (c: { id: string }, sessionId: string) => `/chat/${sessionId}?comment=${c.id}`);
vi.mock('./target', () => ({ commentSessionId, commentPath }));
const findSlackUserIdByEmail = vi.fn(async (email: string) => `U-${email}` as string | null);
/** As the real one: null on any Slack error. */
const getSlackUserIdByEmail = (email: string) => findSlackUserIdByEmail(email).catch(() => null);
const postMessage = vi.fn(async (_params: { channel: string; text: string; blocks: object[] }) => ({ ts: '1' }));
let slack = true;
vi.mock('@/lib/slack/credentials', () => ({
  getSlackClient: async () => (slack ? { findSlackUserIdByEmail, getSlackUserIdByEmail, postMessage } : null),
  hasSlack: async () => slack,
}));
vi.mock('@/lib/org-config/get-branding', () => ({ getBranding: async () => ({ productName: 'query.new' }) }));
vi.mock('@/lib/app-url', () => ({ getAppUrl: () => 'https://app.example' }));
const emailNotifications = vi.fn(async () => {});
vi.mock('@/lib/notifications/email', () => ({ emailNotifications }));
let nonMembers = new Set<string>();
vi.mock('@/lib/orgs/membership', () => ({ isOrgMember: async (id: string) => !nonMembers.has(id) }));

const { notifyThreadComment, sendQueuedThreadDms, threadDm, THREAD_DM_MAX_COMMENTS } = await import('./notify-thread');

const ORG = '00000000-0000-0000-0000-000000000001';
const AUTHOR = { id: 'author', email: 'author@acme.com' };
const profile = (id: string, slackOn = true) => ({ id, email: `${id}@acme.com`, slack: slackOn });
/** The session's owner is `owner`; `ids` may view it. */
function viewers(...ids: string[]) {
  getSessionAccess.mockImplementation(async (_s, userId) => ({ canView: ids.includes(userId), title: 'Revenue deep dive', ownerId: 'owner' }) as SessionAccess);
}
const reply = (content = 'Looks right to me', extra = {}) => ({ id: 'c2', artifactId: null, messageId: 'm1', parentId: 'c1', content, ...extra });
const newThread = (content = 'Why is March down?', extra = {}) => ({ id: 'c1', artifactId: null, messageId: 'm1', parentId: null, content, ...extra });
const notified = () => inserts.filter((i) => i.table === 'notifications').flatMap((i) => i.rows);
const queued = () => inserts.filter((i) => i.table === 'comment_reply_slack_queue').flatMap((i) => i.rows);

beforeEach(() => {
  rows = {};
  dueGroups = [];
  claimed = [];
  inserts.length = 0;
  deletes.length = 0;
  nonMembers = new Set();
  slack = true;
  getSessionAccess.mockReset();
  commentSessionId.mockClear();
  postMessage.mockClear();
  findSlackUserIdByEmail.mockClear();
  profileFilter.ids = null;
  emailNotifications.mockClear();
});

describe('notifyThreadComment', () => {
  it("notifies a reply's other thread participants in the app, linking to the comment", async () => {
    rows.artifact_comments = [{ userId: 'jane' }, { userId: 'author' }, { userId: 'bob' }];
    rows.profiles = [profile('jane'), profile('bob')];
    viewers('author', 'jane', 'bob');
    await notifyThreadComment({ comment: reply(), author: AUTHOR, orgId: ORG });
    expect(notified()).toEqual(['jane', 'bob'].map((userId) => ({
      orgId: ORG,
      userId,
      type: 'comment_reply',
      title: 'author@acme.com replied in a thread',
      body: 'On "Revenue deep dive": Looks right to me',
      commentId: 'c2',
      link: '/chat/s1?comment=c2',
    })));
    expect(emailNotifications).toHaveBeenCalledWith(ORG, ['n0', 'n1']);
  });

  it("notifies the chat's owner of a new thread", async () => {
    rows.profiles = [profile('owner')];
    viewers('author', 'owner');
    await notifyThreadComment({ comment: newThread(), author: AUTHOR, orgId: ORG });
    expect(notified()).toMatchObject([{ userId: 'owner', title: 'author@acme.com commented' }]);
  });

  it("notifies a paper's owner of a new thread, under the paper's title", async () => {
    rows.papers = [{ title: 'Q1 review', userId: 'paper-owner' }];
    rows.profiles = [profile('paper-owner')];
    viewers('author', 'paper-owner');
    await notifyThreadComment({ comment: newThread('Source?', { messageId: null, paperId: 'p1' }), author: AUTHOR, orgId: ORG });
    expect(notified()).toMatchObject([{ userId: 'paper-owner', body: 'On "Q1 review": Source?' }]);
  });

  it('notifies nobody of their own comment', async () => {
    rows.profiles = [];
    getSessionAccess.mockImplementation(async () => ({ canView: true, title: 't', ownerId: 'author' }) as SessionAccess);
    await notifyThreadComment({ comment: newThread(), author: AUTHOR, orgId: ORG });
    expect(notified()).toEqual([]);
  });

  it("notifies the person who asked of the agent's reply in their thread (@query), under the product's name", async () => {
    rows.artifact_comments = [{ userId: 'author', authorKind: 'user' }, { userId: 'jane', authorKind: 'user' }, { userId: 'author', authorKind: 'agent' }];
    rows.profiles = [profile('author'), profile('jane')];
    viewers('author', 'jane');
    await notifyThreadComment({ comment: reply('Fixed the source.', { authorKind: 'agent', paperId: 'p1', messageId: null }), author: AUTHOR, orgId: ORG });
    expect(notified().map((n) => n.userId)).toEqual(['author', 'jane']);
    expect(notified()[0].title).toBe('query.new replied in a thread');
  });

  it("doesn't notify the person whose run replied in a thread they never wrote in", async () => {
    rows.artifact_comments = [{ userId: 'jane', authorKind: 'user' }, { userId: 'author', authorKind: 'agent' }];
    rows.profiles = [profile('author'), profile('jane')];
    viewers('author', 'jane');
    await notifyThreadComment({ comment: reply('Done.', { authorKind: 'agent', paperId: 'p1', messageId: null }), author: AUTHOR, orgId: ORG });
    expect(notified().map((n) => n.userId)).toEqual(['jane']);
  });

  it("notifies a paper's owner of a thread someone's run started (a review), not the person whose run it was", async () => {
    rows.papers = [{ title: 'Q1 review', userId: 'paper-owner' }];
    rows.profiles = [profile('author'), profile('paper-owner')];
    viewers('author', 'paper-owner');
    await notifyThreadComment({ comment: newThread('Source?', { authorKind: 'agent', messageId: null, paperId: 'p1' }), author: AUTHOR, orgId: ORG });
    expect(notified()).toMatchObject([{ userId: 'paper-owner', title: 'query.new commented' }]);
  });

  it("notifies nobody of a thread their own run started on their own paper", async () => {
    rows.papers = [{ title: 'Q1 review', userId: 'author' }];
    rows.profiles = [profile('author')];
    viewers('author');
    await notifyThreadComment({ comment: newThread('Source?', { authorKind: 'agent', messageId: null, paperId: 'p1' }), author: AUTHOR, orgId: ORG });
    expect(notified()).toEqual([]);
  });

  it('leaves people the comment @mentions to the mention notification', async () => {
    rows.artifact_comments = [{ userId: 'jane' }, { userId: 'bob' }];
    rows.profiles = [profile('jane'), profile('bob')];
    viewers('author', 'jane', 'bob');
    await notifyThreadComment({ comment: reply('@Jane@acme.com can you check?'), author: AUTHOR, orgId: ORG });
    expect(notified().map((n) => n.userId)).toEqual(['bob']);
  });

  it("skips people who can't view the session or left the org", async () => {
    rows.artifact_comments = [{ userId: 'jane' }, { userId: 'bob' }, { userId: 'eve' }];
    rows.profiles = [profile('jane'), profile('bob'), profile('eve')];
    nonMembers.add('eve');
    viewers('author', 'jane', 'eve');
    await notifyThreadComment({ comment: reply(), author: AUTHOR, orgId: ORG });
    expect(notified().map((n) => n.userId)).toEqual(['jane']);
  });

  it("notifies no one of a comment on a session its author can't view", async () => {
    rows.artifact_comments = [{ userId: 'jane' }];
    rows.profiles = [profile('jane')];
    viewers('jane');
    await notifyThreadComment({ comment: reply(), author: AUTHOR, orgId: ORG });
    expect(notified()).toEqual([]);
  });

  it("queues a Slack DM on the thread for those who haven't turned them off", async () => {
    rows.artifact_comments = [{ userId: 'jane' }, { userId: 'bob' }];
    rows.profiles = [profile('jane'), profile('bob', false)];
    viewers('author', 'jane', 'bob');
    await notifyThreadComment({ comment: reply(), author: AUTHOR, orgId: ORG, appUrl: 'https://pr-1.example' });
    expect(queued()).toEqual([{ orgId: ORG, userId: 'jane', threadId: 'c1', commentId: 'c2', appUrl: 'https://pr-1.example' }]);
  });

  it('queues no DM in an org without Slack', async () => {
    slack = false;
    rows.artifact_comments = [{ userId: 'jane' }];
    rows.profiles = [profile('jane')];
    viewers('author', 'jane');
    await notifyThreadComment({ comment: reply(), author: AUTHOR, orgId: ORG });
    expect(notified().map((n) => n.userId)).toEqual(['jane']);
    expect(queued()).toEqual([]);
  });

  it('never throws', async () => {
    commentSessionId.mockRejectedValueOnce(new Error('db down'));
    const error = vi.spyOn(console, 'error').mockImplementation(() => {});
    await expect(notifyThreadComment({ comment: reply(), author: AUTHOR, orgId: ORG })).resolves.toBeUndefined();
    expect(error).toHaveBeenCalled();
    error.mockRestore();
  });
});

describe('sendQueuedThreadDms', () => {
  const comment = (id: string, content: string, email: string, parentId: string | null = 'c1') => ({ id, artifactId: null, messageId: 'm1', paperId: null, parentId, content, authorKind: 'user', email });

  it("sends a person one DM of a thread's queued comments, as they read now", async () => {
    dueGroups = [{ orgId: ORG, userId: 'jane', threadId: 'c1', upTo: '2026-12-02 10:00:00.123456+00' }];
    claimed = [
      { commentId: 'c2', appUrl: null, createdAt: new Date('2026-12-02T09:59:00Z') },
      { commentId: 'c3', appUrl: 'https://pr-1.example', createdAt: new Date('2026-12-02T10:00:00Z') },
    ];
    rows.artifact_comments = [comment('c2', 'First reply', 'bob@acme.com'), comment('c3', 'Second reply', 'eve@acme.com')];
    rows.profiles = [{ email: 'jane@acme.com', disabledAt: null, slack: true }];
    viewers('jane');
    expect(await sendQueuedThreadDms(new Date('2026-12-02T10:01:30Z'))).toBe(1);
    expect(deletes).toEqual(['comment_reply_slack_queue']);
    expect(postMessage).toHaveBeenCalledTimes(1);
    const { channel, text, blocks } = postMessage.mock.calls[0][0];
    expect(channel).toBe('U-jane@acme.com');
    expect(text).toBe('2 new comments in a thread on "Revenue deep dive"');
    const json = JSON.stringify(blocks);
    expect(json).toContain('*bob@acme.com*\\n>First reply');
    expect(json).toContain('*eve@acme.com*\\n>Second reply');
    expect(json).toContain('<https://pr-1.example/chat/s1?comment=c3|Open in query.new>');
  });

  it('sends nothing when another replica claimed the comments first', async () => {
    dueGroups = [{ orgId: ORG, userId: 'jane', threadId: 'c1', upTo: 'x' }];
    claimed = [];
    expect(await sendQueuedThreadDms()).toBe(0);
    expect(postMessage).not.toHaveBeenCalled();
  });

  it("logs a Slack lookup that fails (rate limit, outage) instead of taking it for no Slack account", async () => {
    dueGroups = [{ orgId: ORG, userId: 'jane', threadId: 'c1', upTo: 'x' }];
    claimed = [{ commentId: 'c2', appUrl: null, createdAt: new Date() }];
    rows.artifact_comments = [comment('c2', 'Reply', 'bob@acme.com')];
    rows.profiles = [{ email: 'jane@acme.com', disabledAt: null, slack: true }];
    viewers('jane');
    findSlackUserIdByEmail.mockRejectedValueOnce(new Error('Slack API error: ratelimited'));
    const error = vi.spyOn(console, 'error').mockImplementation(() => {});
    expect(await sendQueuedThreadDms()).toBe(0);
    expect(error).toHaveBeenCalledWith('[comments] thread Slack DM failed (non-fatal):', expect.objectContaining({ message: 'Slack API error: ratelimited' }));
    expect(postMessage).not.toHaveBeenCalled();
    error.mockRestore();
  });

  it('sends nothing to someone who turned the DMs off or can no longer view the session', async () => {
    dueGroups = [{ orgId: ORG, userId: 'jane', threadId: 'c1', upTo: 'x' }];
    claimed = [{ commentId: 'c2', appUrl: null, createdAt: new Date() }];
    rows.artifact_comments = [comment('c2', 'Reply', 'bob@acme.com')];
    rows.profiles = [{ email: 'jane@acme.com', disabledAt: null, slack: false }];
    viewers('jane');
    expect(await sendQueuedThreadDms()).toBe(0);
    rows.profiles = [{ email: 'jane@acme.com', disabledAt: null, slack: true }];
    viewers();
    expect(await sendQueuedThreadDms()).toBe(0);
    expect(postMessage).not.toHaveBeenCalled();
  });
});

describe('threadDm', () => {
  const base = { title: 'Revenue <deep> dive', url: 'https://app.example/chat/s1?comment=c2', productName: 'query.new' };

  it('names the author of a single reply and quotes it', () => {
    const { text, blocks } = threadDm({ ...base, comments: [{ author: 'bob@acme.com', content: 'Agreed\n& shipped', isReply: true }] });
    expect(text).toBe('bob@acme.com replied in a thread on "Revenue &lt;deep&gt; dive"');
    expect(blocks[0]).toEqual({ type: 'section', text: { type: 'mrkdwn', text: '*bob@acme.com* replied in a thread on *Revenue &lt;deep&gt; dive*:\n>Agreed\n>&amp; shipped' } });
  });

  it('says a new thread was started', () => {
    const { text } = threadDm({ ...base, comments: [{ author: 'bob@acme.com', content: 'Hm', isReply: false }] });
    expect(text).toContain('commented on');
  });

  it('shows the latest comments of a long burst and counts the rest', () => {
    const comments = Array.from({ length: THREAD_DM_MAX_COMMENTS + 3 }, (_, i) => ({ author: `u${i}@acme.com`, content: `c${i}`, isReply: true }));
    const { blocks } = threadDm({ ...base, comments });
    expect(blocks).toHaveLength(1 + THREAD_DM_MAX_COMMENTS + 1);
    expect(JSON.stringify(blocks[1])).toContain('u3@acme.com');
    expect(JSON.stringify(blocks.at(-1))).toContain('3 earlier comments not shown');
  });
});
