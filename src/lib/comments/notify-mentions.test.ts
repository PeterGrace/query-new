import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { PgDialect } from 'drizzle-orm/pg-core';
import type { SQL } from 'drizzle-orm';
import type { SessionAccess } from '@/lib/sessions/access';

/**
 * notifyCommentMentions: who gets an in-app notification and a Slack DM for an
 * @mention. The DB is mocked: the profile lookup resolves to `profileRows`.
 * The insert must go through ON CONFLICT DO NOTHING, as the unique index
 * uq_notifications_comment_mention does in Postgres: a row for a user in
 * `alreadyNotified` is dropped, the others are kept in `inserted` and
 * returned with an id.
 */

let profileRows: { id: string; email: string | null }[] = [];
let alreadyNotified = new Set<string>();
const profileWheres: SQL[] = [];
const inserted: Record<string, unknown>[] = [];
const executed: unknown[] = [];
vi.mock('@/lib/db', () => ({
  db: {
    select: () => ({
      from: () => ({
        where: async (cond: SQL) => {
          profileWheres.push(cond);
          return profileRows;
        },
      }),
    }),
    insert: () => ({
      values: (rows: Record<string, unknown>[]) => ({
        onConflictDoNothing: () => ({
          returning: async () => {
            const kept = rows.filter((r) => !alreadyNotified.has(r.userId as string));
            inserted.push(...kept);
            return kept.map((r, i) => ({ id: `n${i}`, userId: r.userId }));
          },
        }),
      }),
    }),
    execute: async (q: unknown) => void executed.push(q),
  },
}));

const getSessionAccess = vi.fn<(sessionId: string, userId: string, orgId: string) => Promise<SessionAccess | null>>();
vi.mock('@/lib/sessions/access', () => ({ getSessionAccess }));

const commentSessionId = vi.fn<() => Promise<string | null>>();
const commentPath = vi.fn(async (c: { id: string }, sessionId: string, _orgId: string) => `/chat/${sessionId}?comment=${c.id}`);
vi.mock('./target', () => ({ commentSessionId, commentPath }));

const getSlackUserIdByEmail = vi.fn<(email: string) => Promise<string | null>>();
const postMessage = vi.fn<(params: { channel: string; text: string; blocks?: object[] }) => Promise<{ ts: string }>>();
/** Orgs with their own Slack app; the client stands for it. */
let slackOrgs = new Set<string>();
const getSlackClient = vi.fn(async (orgId: string) => (slackOrgs.has(orgId) ? { getSlackUserIdByEmail, postMessage } : null));
vi.mock('@/lib/slack/credentials', () => ({ getSlackClient }));
const getBranding = vi.fn(async (_orgId: string) => ({ productName: 'query.new' }));
vi.mock('@/lib/org-config/get-branding', () => ({ getBranding }));
/** People outside the org the comment was posted in; everyone else is a member. */
let nonMembers = new Set<string>();
const isOrgMember = vi.fn(async (profileId: string, _orgId: string) => !nonMembers.has(profileId));
vi.mock('@/lib/orgs/membership', () => ({ isOrgMember }));

const { notifyCommentMentions } = await import('./notify-mentions');
const { MAX_MENTIONS_PER_COMMENT } = await import('./mentions');
const { SINGLE_ORG_ID } = await import('@/lib/db/schema');

const ORG_ID = SINGLE_ORG_ID;
const OTHER_ORG_ID = '77777777-7777-4777-8777-777777777777';

const AUTHOR = { id: 'author', email: 'author@acme.com' };
const JANE = { id: 'jane', email: 'jane@acme.com' };
const BOB = { id: 'bob', email: 'bob@acme.com' };
const comment = (content: string) => ({ id: 'c1', artifactId: 'a1', messageId: null, content });
const access = (canView: boolean, title = 'Revenue deep dive') => ({ canView, title }) as SessionAccess;
/** Users who may view the session; everyone else may not. */
function viewers(...ids: string[]) {
  getSessionAccess.mockImplementation(async (_s, userId) => access(ids.includes(userId)));
}
const notifiedUserIds = () => inserted.map((r) => r.userId);

beforeEach(() => {
  profileRows = [];
  alreadyNotified = new Set();
  nonMembers = new Set();
  isOrgMember.mockClear();
  getBranding.mockClear();
  profileWheres.length = 0;
  inserted.length = 0;
  executed.length = 0;
  getSessionAccess.mockReset();
  commentSessionId.mockReset().mockResolvedValue('s1');
  getSlackUserIdByEmail.mockReset().mockImplementation(async (email) => `U-${email}`);
  postMessage.mockReset().mockResolvedValue({ ts: '1' });
  slackOrgs = new Set();
  getSlackClient.mockClear();
  // The deployment's token: no org without its own Slack may DM through it.
  vi.stubEnv('SLACK_BOT_TOKEN', 'xoxb-deployment');
  vi.stubEnv('APP_URL', 'https://app.example');
});

afterEach(() => {
  vi.unstubAllEnvs();
  vi.restoreAllMocks();
});

describe('notifyCommentMentions in-app', () => {
  it('notifies a mentioned person who can view the session, linking to the comment', async () => {
    profileRows = [JANE];
    viewers(AUTHOR.id, JANE.id);
    await notifyCommentMentions({ comment: comment('@jane@acme.com have a look'), author: AUTHOR, orgId: ORG_ID });
    expect(inserted).toEqual([
      {
        orgId: ORG_ID,
        userId: 'jane',
        type: 'comment_mention',
        title: 'author@acme.com mentioned you',
        body: 'On "Revenue deep dive": @jane@acme.com have a look',
        commentId: 'c1',
        link: '/chat/s1?comment=c1',
      },
    ]);
  });

  it('pushes each new notification over the user_notifications channel', async () => {
    profileRows = [JANE, BOB];
    viewers(AUTHOR.id, JANE.id, BOB.id);
    await notifyCommentMentions({ comment: comment('@jane@acme.com @bob@acme.com'), author: AUTHOR, orgId: ORG_ID });
    const payloads = executed.map((q) => new PgDialect().sqlToQuery(q as SQL).params);
    expect(payloads).toEqual([['jane:n0'], ['bob:n1']]);
  });

  it('skips a mentioned person who cannot view the session', async () => {
    profileRows = [JANE, BOB];
    viewers(AUTHOR.id, JANE.id);
    await notifyCommentMentions({ comment: comment('@jane@acme.com @bob@acme.com'), author: AUTHOR, orgId: ORG_ID });
    expect(notifiedUserIds()).toEqual(['jane']);
  });

  it('checks session access in the org the comment was posted in', async () => {
    profileRows = [JANE];
    viewers(AUTHOR.id, JANE.id);
    await notifyCommentMentions({ comment: comment('@jane@acme.com'), author: AUTHOR, orgId: OTHER_ORG_ID });
    expect(getSessionAccess.mock.calls).toEqual([
      ['s1', AUTHOR.id, OTHER_ORG_ID],
      ['s1', JANE.id, OTHER_ORG_ID],
    ]);
    expect(commentPath).toHaveBeenCalledWith(expect.objectContaining({ id: 'c1' }), 's1', OTHER_ORG_ID);
    expect(inserted).toEqual([expect.objectContaining({ userId: 'jane', orgId: OTHER_ORG_ID })]);
  });

  it('skips a mentioned person outside the org, even on a session anyone signed in may view', async () => {
    profileRows = [JANE, BOB];
    nonMembers = new Set([BOB.id]);
    viewers(AUTHOR.id, JANE.id, BOB.id);
    await notifyCommentMentions({ comment: comment('@jane@acme.com @bob@acme.com'), author: AUTHOR, orgId: OTHER_ORG_ID });
    expect(isOrgMember).toHaveBeenCalledWith(BOB.id, OTHER_ORG_ID);
    expect(notifiedUserIds()).toEqual(['jane']);
  });

  it('notifies no one when the author cannot view the session', async () => {
    profileRows = [JANE];
    viewers(JANE.id);
    await notifyCommentMentions({ comment: comment('@jane@acme.com'), author: AUTHOR, orgId: ORG_ID });
    expect(inserted).toEqual([]);
  });

  it('does not notify the author for mentioning themselves', async () => {
    viewers(AUTHOR.id);
    await notifyCommentMentions({ comment: comment('note to self @Author@acme.com'), author: AUTHOR, orgId: ORG_ID });
    expect(getSessionAccess).not.toHaveBeenCalled();
    expect(inserted).toEqual([]);
  });

  it('looks recipients up by lowercased email among profiles that are not disabled', async () => {
    viewers(AUTHOR.id);
    await notifyCommentMentions({ comment: comment('@Jane@acme.com'), author: AUTHOR, orgId: ORG_ID });
    const q = new PgDialect().sqlToQuery(profileWheres[0]);
    expect(q.sql).toContain('lower("app"."profiles"."email") in ($1)');
    expect(q.sql).toContain('"app"."profiles"."disabled_at" is null');
    expect(q.params).toEqual(['jane@acme.com']);
  });

  it('does nothing for an email with no profile', async () => {
    profileRows = [];
    viewers(AUTHOR.id);
    await notifyCommentMentions({ comment: comment('@ghost@acme.com'), author: AUTHOR, orgId: ORG_ID });
    expect(inserted).toEqual([]);
  });

  it('on an edit, notifies only the mentions the edit added', async () => {
    profileRows = [BOB];
    viewers(AUTHOR.id, JANE.id, BOB.id);
    await notifyCommentMentions({
      comment: comment('@jane@acme.com and @bob@acme.com'),
      author: AUTHOR, orgId: ORG_ID,
      previousContent: '@jane@acme.com',
    });
    expect(notifiedUserIds()).toEqual(['bob']);
  });

  it('on an edit, does not treat a mention past the cap in the old text as added', async () => {
    const others = Array.from({ length: MAX_MENTIONS_PER_COMMENT }, (_, i) => `@u${i}@acme.com`).join(' ');
    profileRows = [JANE];
    viewers(AUTHOR.id, JANE.id);
    await notifyCommentMentions({
      comment: comment('@jane@acme.com'),
      author: AUTHOR, orgId: ORG_ID,
      previousContent: `${others} @jane@acme.com`,
    });
    expect(inserted).toEqual([]);
  });

  it('on an edit, does not notify again someone this comment already notified', async () => {
    profileRows = [JANE];
    alreadyNotified = new Set([JANE.id]);
    viewers(AUTHOR.id, JANE.id);
    await notifyCommentMentions({ comment: comment('@jane@acme.com'), author: AUTHOR, orgId: ORG_ID, previousContent: 'removed her' });
    expect(inserted).toEqual([]);
    expect(executed).toEqual([]);
  });

  it('treats an edit of an empty comment like any other edit, notifying the added mention', async () => {
    profileRows = [JANE];
    viewers(AUTHOR.id, JANE.id);
    await notifyCommentMentions({ comment: comment('@jane@acme.com'), author: AUTHOR, orgId: ORG_ID, previousContent: '' });
    expect(notifiedUserIds()).toEqual(['jane']);
  });

  it('notifies a person mentioned by name, showing the name in the notification', async () => {
    profileRows = [JANE];
    viewers(AUTHOR.id, JANE.id);
    await notifyCommentMentions({ comment: comment('@[Jane Doe](jane@acme.com) can you verify this data?'), author: AUTHOR, orgId: ORG_ID });
    expect(notifiedUserIds()).toEqual(['jane']);
    expect(inserted[0].body).toBe('On "Revenue deep dive": @Jane Doe can you verify this data?');
  });

  it('shortens a long comment in the notification body', async () => {
    profileRows = [JANE];
    viewers(AUTHOR.id, JANE.id);
    await notifyCommentMentions({ comment: comment(`@jane@acme.com ${'x'.repeat(500)}`), author: AUTHOR, orgId: ORG_ID });
    const body = inserted[0].body as string;
    expect(body.endsWith('…')).toBe(true);
    expect(body.length).toBeLessThan(250);
  });

  it('never throws when the database fails', async () => {
    commentSessionId.mockRejectedValue(new Error('db down'));
    const error = vi.spyOn(console, 'error').mockImplementation(() => {});
    await expect(notifyCommentMentions({ comment: comment('@jane@acme.com'), author: AUTHOR, orgId: ORG_ID })).resolves.toBeUndefined();
    expect(error).toHaveBeenCalled();
  });
});

describe('notifyCommentMentions Slack DM', () => {
  it('sends no DM when Slack is not configured', async () => {
    profileRows = [JANE];
    viewers(AUTHOR.id, JANE.id);
    await notifyCommentMentions({ comment: comment('@jane@acme.com'), author: AUTHOR, orgId: ORG_ID });
    expect(getSlackUserIdByEmail).not.toHaveBeenCalled();
    expect(postMessage).not.toHaveBeenCalled();
  });

  it('DMs each notified person when Slack is configured', async () => {
    slackOrgs.add(ORG_ID);
    profileRows = [JANE, BOB];
    viewers(AUTHOR.id, JANE.id, BOB.id);
    await notifyCommentMentions({ comment: comment('@jane@acme.com @bob@acme.com'), author: AUTHOR, orgId: ORG_ID });
    expect(postMessage.mock.calls.map(([params]) => params.channel)).toEqual(['U-jane@acme.com', 'U-bob@acme.com']);
  });

  it('escapes Slack control characters from the comment in the DM', async () => {
    slackOrgs.add(ORG_ID);
    profileRows = [JANE];
    viewers(AUTHOR.id, JANE.id);
    await notifyCommentMentions({ comment: comment('@jane@acme.com check <!channel> & this'), author: AUTHOR, orgId: ORG_ID });
    expect(JSON.stringify(postMessage.mock.calls[0][0].blocks)).toContain('&lt;!channel&gt; &amp; this');
  });

  it('quotes the whole comment in the DM, not the notification body', async () => {
    slackOrgs.add(ORG_ID);
    profileRows = [JANE];
    viewers(AUTHOR.id, JANE.id);
    const long = `@jane@acme.com ${'word '.repeat(100)}end\nsecond line`;
    await notifyCommentMentions({ comment: comment(long), author: AUTHOR, orgId: ORG_ID });
    const section = (postMessage.mock.calls[0][0].blocks![0] as { text: { text: string } }).text.text;
    expect(section).toContain('end\n>second line');
  });

  it('links the DM to the comment at the absolute app URL', async () => {
    slackOrgs.add(ORG_ID);
    profileRows = [JANE];
    viewers(AUTHOR.id, JANE.id);
    await notifyCommentMentions({ comment: comment('@jane@acme.com'), author: AUTHOR, orgId: ORG_ID });
    expect(JSON.stringify(postMessage.mock.calls[0][0].blocks)).toContain('<https://app.example/chat/s1?comment=c1|Open in query.new>');
  });

  it("names the org's product in the DM", async () => {
    slackOrgs.add(ORG_ID);
    profileRows = [JANE];
    viewers(AUTHOR.id, JANE.id);
    await notifyCommentMentions({ comment: comment('@jane@acme.com'), author: AUTHOR, orgId: ORG_ID });
    expect(getBranding).toHaveBeenCalledWith(ORG_ID);
  });

  it("sends no DM for a comment in an org without its own Slack, though the deployment's org has one", async () => {
    slackOrgs.add(ORG_ID);
    profileRows = [JANE];
    viewers(AUTHOR.id, JANE.id);
    await notifyCommentMentions({ comment: comment('@jane@acme.com'), author: AUTHOR, orgId: OTHER_ORG_ID });
    expect(notifiedUserIds()).toEqual(['jane']);
    expect(getSlackClient).toHaveBeenCalledWith(OTHER_ORG_ID);
    expect(getSlackClient).not.toHaveBeenCalledWith(ORG_ID);
    expect(getSlackUserIdByEmail).not.toHaveBeenCalled();
    expect(postMessage).not.toHaveBeenCalled();
  });

  it("DMs through the comment's org's own Slack app", async () => {
    slackOrgs.add(OTHER_ORG_ID);
    profileRows = [JANE];
    viewers(AUTHOR.id, JANE.id);
    await notifyCommentMentions({ comment: comment('@jane@acme.com'), author: AUTHOR, orgId: OTHER_ORG_ID });
    expect(getSlackClient.mock.calls).toEqual([[OTHER_ORG_ID]]);
    expect(postMessage.mock.calls.map(([params]) => params.channel)).toEqual(['U-jane@acme.com']);
  });

  it('sends no DM to someone this comment already notified', async () => {
    slackOrgs.add(ORG_ID);
    profileRows = [JANE, BOB];
    alreadyNotified = new Set([JANE.id]);
    viewers(AUTHOR.id, JANE.id, BOB.id);
    await notifyCommentMentions({ comment: comment('@jane@acme.com @bob@acme.com'), author: AUTHOR, orgId: ORG_ID, previousContent: '' });
    expect(postMessage.mock.calls.map(([params]) => params.channel)).toEqual(['U-bob@acme.com']);
  });

  it('sends no DM to a person who cannot view the session', async () => {
    slackOrgs.add(ORG_ID);
    profileRows = [BOB];
    viewers(AUTHOR.id);
    await notifyCommentMentions({ comment: comment('@bob@acme.com'), author: AUTHOR, orgId: ORG_ID });
    expect(postMessage).not.toHaveBeenCalled();
  });

  it('keeps the in-app notification when the Slack DM fails', async () => {
    slackOrgs.add(ORG_ID);
    profileRows = [JANE];
    viewers(AUTHOR.id, JANE.id);
    postMessage.mockRejectedValue(new Error('channel_not_found'));
    const error = vi.spyOn(console, 'error').mockImplementation(() => {});
    await notifyCommentMentions({ comment: comment('@jane@acme.com'), author: AUTHOR, orgId: ORG_ID });
    expect(notifiedUserIds()).toEqual(['jane']);
    expect(error).toHaveBeenCalledWith(expect.stringContaining('Slack DM failed'), expect.any(Error));
  });
});
