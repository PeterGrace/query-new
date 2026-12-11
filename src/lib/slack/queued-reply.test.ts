import { beforeEach, describe, expect, it, vi } from 'vitest';
import type { SQL } from 'drizzle-orm';
import { PgDialect } from 'drizzle-orm/pg-core';

// A Slack reply's run, whether it ran at once or was queued behind the thread's
// run (handle-reply.ts), is answered in the thread where it ends: its terminal
// site calls postQueuedSlackReply, which claims the post on the message's
// slack_reply, posts, and marks it posted (or releases it to retry).

const results = vi.hoisted(() => [] as Array<unknown[] | Promise<unknown[]>>);
const updates = vi.hoisted(() => [] as Array<{ set: string; where: string }>);
const selects = vi.hoisted(() => [] as Array<{ where: string; scope: unknown }>);
const postMessage = vi.hoisted(() => vi.fn());
const slackClient = vi.hoisted(() => ({ value: true, throws: false }));
const dialect = new PgDialect();
const render = (s: SQL) => dialect.sqlToQuery(s).sql;

vi.mock('@/lib/db', async () => {
  const { currentOrg } = await import('@/lib/db/org-context');
  const chain = (kind: 'select' | 'update'): Record<string, unknown> => {
    const op = { set: '', where: '', scope: currentOrg() as unknown };
    if (kind === 'update') updates.push(op);
    else selects.push(op);
    const c: Record<string, unknown> = {
      from: () => c,
      innerJoin: () => c,
      orderBy: () => c,
      limit: () => c,
      set: (v: { metadata: SQL }) => ((op.set = render(v.metadata)), c),
      where: (cond: SQL) => ((op.where = render(cond)), c),
      returning: () => c,
      then: (resolve: (v: unknown) => unknown, reject?: (e: unknown) => unknown) =>
        Promise.resolve(results.shift() ?? []).then(resolve, reject),
    };
    return c;
  };
  return { db: { select: () => chain('select'), update: () => chain('update') } };
});
vi.mock('./credentials', () => ({
  getSlackClient: async () => {
    if (slackClient.throws) throw new Error('credentials db error');
    return slackClient.value ? { postMessage } : null;
  },
}));

const { postQueuedSlackReply, recoverUnpostedSlackReplies, slackFailureText, FAILED_REPLY, NO_ANSWER_REPLY } = await import('./queued-reply');
const { SlackApiError } = await import('./client');

const THREAD = { channel: 'C1', threadTs: '1.0' };
const RUN = (status: string) => [{ messageId: 'm1', status }];

beforeEach(() => {
  results.length = 0;
  updates.length = 0;
  selects.length = 0;
  postMessage.mockReset();
  slackClient.value = true;
  slackClient.throws = false;
  vi.spyOn(console, 'warn').mockImplementation(() => {});
  vi.spyOn(console, 'error').mockImplementation(() => {});
});

describe('postQueuedSlackReply', () => {
  it("posts the run's own reply to its thread, then marks it posted", async () => {
    results.push(RUN('completed'), [THREAD], [{ content: 'Signups rose 12%.' }]);
    await postQueuedSlackReply('run-1', 'org-1', { replyId: 'reply-1' });
    expect(postMessage).toHaveBeenCalledExactlyOnceWith({ channel: 'C1', text: 'Signups rose 12%.', thread_ts: '1.0' });
    const [claim, done] = updates;
    // The claim only takes a reply with a thread, not claimed or posted, under its attempt bound.
    expect(claim.where).toContain(`->'slack_reply' ? 'channel'`);
    expect(claim.where).toContain(`->'slack_reply'->>'state' IS NULL`);
    expect(claim.where).toMatch(/'attempts'\)::int, 0\) < \$\d/);
    expect(claim.set).toContain(`'state', 'posting'`);
    expect(done.set).toContain(`'{slack_reply,state}'`);
    expect(updates).toHaveLength(2);
  });

  it('posts a short note when the run finished without an answer', async () => {
    results.push(RUN('completed'), [THREAD]);
    await postQueuedSlackReply('run-1', 'org-1', { replyId: null });
    expect(postMessage).toHaveBeenCalledExactlyOnceWith({ channel: 'C1', text: NO_ANSWER_REPLY, thread_ts: '1.0' });
  });

  it('says the run failed without its raw error, and logs the error', async () => {
    results.push(RUN('failed'), [THREAD]);
    await postQueuedSlackReply('run-1', 'org-1', { error: '400 {"type":"invalid_request_error","message":"prompt is too long"}' });
    expect(postMessage).toHaveBeenCalledExactlyOnceWith({ channel: 'C1', text: FAILED_REPLY, thread_ts: '1.0' });
    expect(console.warn).toHaveBeenCalledWith(expect.stringContaining('prompt is too long'));
  });

  it('releases the claim when Slack refuses the post, so a later call can retry', async () => {
    postMessage.mockRejectedValueOnce(new SlackApiError('ratelimited'));
    results.push(RUN('completed'), [THREAD], [{ content: 'answer' }]);
    await expect(postQueuedSlackReply('run-1', 'org-1', { replyId: 'reply-1' })).resolves.toBeUndefined();
    expect(updates).toHaveLength(2);
    expect(updates[1].set).toContain(`- 'state'`);
    expect(console.error).toHaveBeenCalled();

    // The retry claims and posts.
    updates.length = 0;
    results.push(RUN('completed'), [THREAD], [{ content: 'answer' }]);
    await postQueuedSlackReply('run-1', 'org-1', { replyId: 'reply-1' });
    expect(postMessage).toHaveBeenCalledTimes(2);
    expect(updates[1].set).toContain(`'{slack_reply,state}'`);
  });

  it.each([
    ['the connection drops', new TypeError('fetch failed')],
    ["Slack's response isn't JSON", new SyntaxError('Unexpected token < in JSON')],
  ])('keeps the claim when the post fails without Slack refusing it (%s): Slack may have posted it', async (_, err) => {
    postMessage.mockRejectedValueOnce(err);
    results.push(RUN('completed'), [THREAD], [{ content: 'answer' }]);
    await expect(postQueuedSlackReply('run-1', 'org-1', { replyId: 'reply-1' })).resolves.toBeUndefined();
    // The claim only: no release, no posted mark.
    expect(updates).toHaveLength(1);
    expect(console.error).toHaveBeenCalled();
  });

  it('posts nothing for a run that was not a Slack reply, or is claimed or posted already (no claim)', async () => {
    results.push(RUN('completed'), []);
    await postQueuedSlackReply('run-1', 'org-1', { replyId: 'reply-1' });
    expect(postMessage).not.toHaveBeenCalled();
    expect(updates).toHaveLength(1);
  });

  it('posts nothing for a cancelled run', async () => {
    results.push(RUN('cancelled'));
    await postQueuedSlackReply('run-1', 'org-1', { replyId: null });
    expect(updates).toEqual([]);
    expect(postMessage).not.toHaveBeenCalled();
  });

  it('releases the claim and warns when the org has no Slack client, so a later call can retry', async () => {
    slackClient.value = false;
    results.push(RUN('completed'), [THREAD], [{ content: 'answer' }]);
    await postQueuedSlackReply('run-1', 'org-1', { replyId: 'reply-1' });
    expect(postMessage).not.toHaveBeenCalled();
    expect(updates).toHaveLength(2);
    expect(updates[1].set).toContain(`- 'state'`);
    expect(console.warn).toHaveBeenCalledWith(expect.stringContaining('without Slack'));

    slackClient.value = true;
    results.push(RUN('completed'), [THREAD], [{ content: 'answer' }]);
    await postQueuedSlackReply('run-1', 'org-1', { replyId: 'reply-1' });
    expect(postMessage).toHaveBeenCalledExactlyOnceWith({ channel: 'C1', text: 'answer', thread_ts: '1.0' });
  });

  it('releases the claim when getSlackClient throws, so a later call can retry', async () => {
    slackClient.throws = true;
    results.push(RUN('completed'), [THREAD], [{ content: 'answer' }]);
    await postQueuedSlackReply('run-1', 'org-1', { replyId: 'reply-1' });
    expect(postMessage).not.toHaveBeenCalled();
    expect(updates).toHaveLength(2);
    expect(updates[1].set).toContain(`- 'state'`);
    expect(console.error).toHaveBeenCalled();
  });

  it('releases the claim when the reply SELECT throws, so a later call can retry', async () => {
    const dbTimeout = Promise.resolve().then(() => { throw new Error('db timeout'); });
    results.push(RUN('completed'), [THREAD], dbTimeout);
    await postQueuedSlackReply('run-1', 'org-1', { replyId: 'reply-1' });
    expect(postMessage).not.toHaveBeenCalled();
    expect(updates).toHaveLength(2);
    expect(updates[1].set).toContain(`- 'state'`);
    expect(console.error).toHaveBeenCalled();
  });

  it('does not release the claim when postMessage succeeds but marking posted fails (no duplicate delivery)', async () => {
    const dbTimeout = Promise.resolve().then(() => { throw new Error('db timeout'); });
    results.push(RUN('completed'), [THREAD], [{ content: 'answer' }], dbTimeout);
    await postQueuedSlackReply('run-1', 'org-1', { replyId: 'reply-1' });
    expect(postMessage).toHaveBeenCalledOnce();
    // Only two updates: claim + finalize attempt; no release update.
    expect(updates).toHaveLength(2);
    expect(updates[1].set).toContain(`'{slack_reply,state}'`);
    expect(console.error).toHaveBeenCalled();
  });

  it('posts no failure for a run that had already completed', async () => {
    results.push(RUN('completed'));
    await postQueuedSlackReply('run-1', 'org-1', { error: 'late failure' });
    expect(updates).toEqual([]);
    expect(postMessage).not.toHaveBeenCalled();
  });
});

describe('recoverUnpostedSlackReplies', () => {
  it('lists unposted replies of recently ended runs across orgs, and posts each in its own org', async () => {
    const { currentOrg } = await import('@/lib/db/org-context');
    const scopes: unknown[] = [];
    postMessage.mockImplementation(async () => scopes.push(currentOrg()));
    results.push(
      [
        { id: 'run-f', orgId: 'org-a', status: 'failed', error: 'boom' },
        { id: 'run-c', orgId: 'org-b', status: 'completed', error: null },
      ],
      // run-f: the run, the claim, marked posted.
      RUN('failed'), [THREAD], [],
      // run-c: its done event's reply, the run, the claim, the reply's text.
      [{ replyId: 'reply-2' }], RUN('completed'), [THREAD], [{ content: 'answer 2' }],
    );

    await recoverUnpostedSlackReplies(new Date('2026-11-15T12:00:00Z'));

    const [listing] = selects;
    expect(listing.scope).toMatchObject({ crossOrg: expect.any(String) });
    expect(listing.where).toMatch(/"status" in \(\$\d, \$\d\)/);
    expect(listing.where).toMatch(/"completed_at" > \$\d/);
    expect(listing.where).toContain(`->'slack_reply'->>'state' IS NULL`);
    expect(listing.where).toMatch(/'attempts'\)::int, 0\) < \$\d/);
    expect(postMessage.mock.calls.map(([p]) => p.text)).toEqual([FAILED_REPLY, 'answer 2']);
    expect(scopes).toEqual([{ orgId: 'org-a' }, { orgId: 'org-b' }]);
    expect(updates.filter((u) => u.set.includes(`'{slack_reply,state}'`))).toHaveLength(2);
  });

  it("still posts the other replies when one reply's recovery throws", async () => {
    const dbTimeout = Promise.resolve().then(() => { throw new Error('db timeout'); });
    results.push(
      [
        { id: 'run-c', orgId: 'org-a', status: 'completed', error: null },
        { id: 'run-f', orgId: 'org-b', status: 'failed', error: 'boom' },
      ],
      // run-c: its done event lookup fails.
      dbTimeout,
      // run-f: the run, the claim, marked posted.
      RUN('failed'), [THREAD], [],
    );

    await recoverUnpostedSlackReplies(new Date('2026-11-15T12:00:00Z'));

    expect(postMessage).toHaveBeenCalledExactlyOnceWith({ channel: 'C1', text: FAILED_REPLY, thread_ts: '1.0' });
    expect(console.error).toHaveBeenCalledWith(expect.stringContaining('run-c'), expect.any(Error));
  });

  it('never throws', async () => {
    results.push(Promise.reject(new Error('db down')));
    await expect(recoverUnpostedSlackReplies()).resolves.toBeUndefined();
    expect(console.error).toHaveBeenCalled();
  });
});

describe('slackFailureText', () => {
  it('keeps an error written for the person who asked: what to set up in Settings', () => {
    const error = 'No warehouse is configured: set one up in Settings → Warehouse first.';
    expect(slackFailureText(error)).toContain(error);
  });

  it('hides anything else behind the generic message', () => {
    expect(slackFailureText('Run exceeded maximum runtime of 1 hour')).toBe(FAILED_REPLY);
    expect(slackFailureText('llm.apiKeyRef: secret ANTHROPIC_KEY not found')).toBe(FAILED_REPLY);
  });
});
