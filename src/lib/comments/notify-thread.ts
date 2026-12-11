import { and, asc, eq, inArray, isNull, or, sql } from 'drizzle-orm';
import { db } from '@/lib/db';
import { runCrossOrg, runWithOrg } from '@/lib/db/org-context';
import { artifactComments, commentReplySlackQueue, notifications, papers, profiles } from '@/lib/db/schema';
import { getSessionAccess, type SessionAccess } from '@/lib/sessions/access';
import { getSlackClient, hasSlack } from '@/lib/slack/credentials';
import { escapeMrkdwn, SECTION_TEXT_MAX } from '@/lib/slack/mrkdwn';
import { getAppUrl } from '@/lib/app-url';
import { getBranding } from '@/lib/org-config/get-branding';
import { emailNotifications } from '@/lib/notifications/email';
import { isOrgMember } from '@/lib/orgs/membership';
import { excerpt, quoteMrkdwn } from './format';
import { mentionsAsText, parseMentions } from './mentions';
import { commentPath, commentSessionId } from './target';

/** A thread's queued comments go out once it has been quiet this long... */
export const THREAD_DM_QUIET_MS = 60_000;
/** ...or once its first queued comment has waited this long, however busy it stays. */
export const THREAD_DM_MAX_WAIT_MS = 5 * 60_000;
/** A DM quotes at most this many comments, the latest; Slack takes 50 blocks. */
export const THREAD_DM_MAX_COMMENTS = 10;

export interface PostedComment {
  id: string;
  artifactId: string | null;
  messageId: string | null;
  paperId?: string | null;
  parentId: string | null;
  content: string;
  /** 'agent': written by the query agent in a run its `author` started. */
  authorKind?: string;
}

/** What a thread is on, for the notification: the paper's title and owner, else the session's. */
async function threadSubject(comment: { paperId?: string | null }, access: SessionAccess, orgId: string) {
  if (comment.paperId) {
    const [paper] = await db
      .select({ title: papers.title, userId: papers.userId })
      .from(papers)
      .where(and(eq(papers.id, comment.paperId), eq(papers.orgId, orgId)));
    if (paper) return { title: paper.title || 'Untitled', ownerId: paper.userId };
  }
  return { title: access.title || 'Untitled conversation', ownerId: access.ownerId };
}

/**
 * Notifies the people a new comment concerns: a reply, everyone else who
 * wrote in its thread; a new thread, the owner of the paper or chat it is on.
 * Each gets an in-app notification (and its email, by their setting), and a
 * Slack DM queued for sendQueuedThreadDms, which groups a thread's replies.
 *
 * The query agent's comment is written under the person whose run wrote it.
 * They are notified of it only in a thread they wrote in themselves (the
 * reply to their @query), not of every comment their run leaves (a paper
 * review, a chat run commenting on papers). Anyone's own comment notifies
 * nobody else of it. People the comment @mentions are left to notifyCommentMentions, so
 * nobody hears of one comment twice. Recipients pass the same checks as a
 * mention's (member of `orgId`, may view the session, not disabled), and so
 * must the author. Edits notify nobody: call this for new comments only.
 *
 * Never throws: a failed notification must not fail the comment.
 */
export async function notifyThreadComment({
  comment,
  author,
  orgId,
  appUrl,
}: {
  comment: PostedComment;
  author: { id: string; email: string };
  orgId: string;
  /** The host the comment was posted on (a preview's own); the Slack DM links there. Default getAppUrl(). */
  appUrl?: string;
}): Promise<void> {
  try {
    const sessionId = await commentSessionId(comment);
    if (!sessionId) return;
    const authorAccess = await getSessionAccess(sessionId, author.id, orgId);
    if (!authorAccess?.canView) return;
    const subject = await threadSubject(comment, authorAccess, orgId);

    const threadId = comment.parentId ?? comment.id;
    const agent = comment.authorKind === 'agent';
    const candidateIds = new Set<string>();
    // Whether the author wrote in the thread themselves, not only through their runs.
    let authorWroteHere = false;
    if (comment.parentId) {
      const writers = await db
        .select({ userId: artifactComments.userId, authorKind: artifactComments.authorKind })
        .from(artifactComments)
        .where(or(eq(artifactComments.id, threadId), eq(artifactComments.parentId, threadId)));
      for (const w of writers) {
        candidateIds.add(w.userId);
        if (w.userId === author.id && w.authorKind !== 'agent') authorWroteHere = true;
      }
    } else {
      candidateIds.add(subject.ownerId);
    }
    if (!(agent && authorWroteHere)) candidateIds.delete(author.id);
    if (candidateIds.size === 0) return;

    const mentioned = new Set(agent ? [] : parseMentions(comment.content));
    const candidates = await db
      .select({ id: profiles.id, email: profiles.email, slack: profiles.slackThreadNotifications })
      .from(profiles)
      .where(and(inArray(profiles.id, [...candidateIds]), isNull(profiles.disabledAt)));

    const recipients: { id: string; slack: boolean }[] = [];
    for (const candidate of candidates) {
      if (!candidate.email || mentioned.has(candidate.email.toLowerCase())) continue;
      if (!(await isOrgMember(candidate.id, orgId))) continue;
      if ((await getSessionAccess(sessionId, candidate.id, orgId))?.canView) {
        recipients.push({ id: candidate.id, slack: candidate.slack });
      }
    }
    if (recipients.length === 0) return;

    const { productName } = await getBranding(orgId);
    const who = agent ? productName : author.email;
    const link = await commentPath(comment, sessionId, orgId);

    const inserted = await db
      .insert(notifications)
      .values(
        recipients.map((r) => ({
          orgId,
          userId: r.id,
          type: 'comment_reply',
          title: comment.parentId ? `${who} replied in a thread` : `${who} commented`,
          body: `On "${subject.title}": ${excerpt(mentionsAsText(comment.content))}`,
          commentId: comment.id,
          link,
        })),
      )
      .returning({ id: notifications.id, userId: notifications.userId });

    await Promise.allSettled(
      inserted.map((n) => db.execute(sql`SELECT pg_notify('user_notifications', ${`${n.userId}:${n.id}`})`)),
    );
    await Promise.all([
      emailNotifications(orgId, inserted.map((n) => n.id)),
      (async () => {
        const wantsSlack = new Set(recipients.filter((r) => r.slack).map((r) => r.id));
        const queued = inserted.filter((n) => wantsSlack.has(n.userId));
        if (queued.length === 0 || !(await hasSlack(orgId))) return;
        await db.insert(commentReplySlackQueue).values(
          queued.map((n) => ({ orgId, userId: n.userId, threadId, commentId: comment.id, appUrl: appUrl ?? null })),
        );
      })(),
    ]);
  } catch (err) {
    console.error('[comments] thread notification failed (non-fatal):', err);
  }
}

interface DmComment {
  author: string;
  content: string;
  isReply: boolean;
}

/** The Slack message for a person's queued comments in one thread, oldest first. */
export function threadDm({ comments, title, url, productName }: { comments: DmComment[]; title: string; url: string; productName: string }) {
  const shown = comments.slice(-THREAD_DM_MAX_COMMENTS);
  const earlier = comments.length - shown.length;
  const on = `*${escapeMrkdwn(title)}*`;
  const heading = comments.length === 1
    ? `*${escapeMrkdwn(comments[0].author)}* ${comments[0].isReply ? 'replied in a thread on' : 'commented on'} ${on}:`
    : `${comments.length} new comments in a thread on ${on}:`;
  const sections = comments.length === 1
    ? [`${heading}\n${quoteMrkdwn(comments[0].content, SECTION_TEXT_MAX - heading.length - 1)}`]
    : [heading, ...shown.map((c) => {
        const by = `*${escapeMrkdwn(c.author)}*`;
        return `${by}\n${quoteMrkdwn(c.content, SECTION_TEXT_MAX - by.length - 1)}`;
      })];
  const context = [
    ...(earlier > 0 ? [`${earlier} earlier ${earlier === 1 ? 'comment' : 'comments'} not shown`] : []),
    `<${url}|Open in ${escapeMrkdwn(productName)}>`,
  ];
  return {
    text: escapeMrkdwn(comments.length === 1
      ? `${comments[0].author} ${comments[0].isReply ? 'replied in a thread on' : 'commented on'} "${title}"`
      : `${comments.length} new comments in a thread on "${title}"`),
    blocks: [
      ...sections.map((text) => ({ type: 'section', text: { type: 'mrkdwn', text } })),
      { type: 'context', elements: context.map((text) => ({ type: 'mrkdwn', text })) },
    ],
  };
}

/**
 * Sends the queued thread DMs that are due: per person and thread, once the
 * thread has been quiet for THREAD_DM_QUIET_MS (or its oldest queued comment
 * has waited THREAD_DM_MAX_WAIT_MS), one DM quoting each comment as it reads
 * now. Deleting the queued rows is the claim, so two replicas can't both send
 * one; a DM that fails after the claim is logged, not retried. Recipients are
 * checked again, as a thread can be closed to them meanwhile, and their
 * setting is read again. Called on every scheduler tick. Never throws.
 */
export async function sendQueuedThreadDms(now: Date = new Date()): Promise<number> {
  let sent = 0;
  try {
    const quietBefore = new Date(now.getTime() - THREAD_DM_QUIET_MS).toISOString();
    const waitedBefore = new Date(now.getTime() - THREAD_DM_MAX_WAIT_MS).toISOString();
    const q = commentReplySlackQueue;
    // org-scope: the sweep finds due DMs in every org; each is sent in its org.
    const due = await runCrossOrg('thread DM sweep: queued DMs of every org', () => db
      .select({ orgId: q.orgId, userId: q.userId, threadId: q.threadId, upTo: sql<string>`max(${q.createdAt})::text` })
      .from(q)
      .groupBy(q.orgId, q.userId, q.threadId)
      .having(sql`max(${q.createdAt}) <= ${quietBefore}::timestamptz OR min(${q.createdAt}) <= ${waitedBefore}::timestamptz`));
    for (const group of due) {
      try {
        if (await runWithOrg(group.orgId, () => sendThreadDm(group))) sent++;
      } catch (err) {
        console.error('[comments] thread Slack DM failed (non-fatal):', err);
      }
    }
  } catch (err) {
    console.error('[comments] thread DM sweep failed (non-fatal):', err);
  }
  return sent;
}

async function sendThreadDm({ orgId, userId, threadId, upTo }: { orgId: string; userId: string; threadId: string; upTo: string }): Promise<boolean> {
  const q = commentReplySlackQueue;
  const claimed = await db
    .delete(q)
    .where(and(eq(q.orgId, orgId), eq(q.userId, userId), eq(q.threadId, threadId), sql`${q.createdAt} <= ${upTo}::timestamptz`))
    .returning({ commentId: q.commentId, appUrl: q.appUrl, createdAt: q.createdAt });
  if (claimed.length === 0) return false;

  const comments = await db
    .select({
      id: artifactComments.id,
      artifactId: artifactComments.artifactId,
      messageId: artifactComments.messageId,
      paperId: artifactComments.paperId,
      parentId: artifactComments.parentId,
      content: artifactComments.content,
      authorKind: artifactComments.authorKind,
      email: profiles.email,
    })
    .from(artifactComments)
    .leftJoin(profiles, eq(profiles.id, artifactComments.userId))
    .where(inArray(artifactComments.id, claimed.map((c) => c.commentId)))
    .orderBy(asc(artifactComments.createdAt));
  const latest = comments.at(-1);
  if (!latest) return false;

  const [recipient] = await db
    .select({ email: profiles.email, disabledAt: profiles.disabledAt, slack: profiles.slackThreadNotifications })
    .from(profiles)
    .where(eq(profiles.id, userId));
  if (!recipient?.email || recipient.disabledAt || !recipient.slack) return false;
  if (!(await isOrgMember(userId, orgId))) return false;
  const sessionId = await commentSessionId(latest);
  if (!sessionId) return false;
  const access = await getSessionAccess(sessionId, userId, orgId);
  if (!access?.canView) return false;

  const slack = await getSlackClient(orgId);
  if (!slack) return false;
  // Throws when Slack can't be asked (rate limit, outage): the claim is spent,
  // so that has to reach the sweep's log, not pass for "no Slack account".
  const slackUserId = await slack.findSlackUserIdByEmail(recipient.email);
  if (!slackUserId) return false;

  const { productName } = await getBranding(orgId);
  const { title } = await threadSubject(latest, access, orgId);
  const appUrl = claimed.reduce((a, b) => (b.createdAt > a.createdAt ? b : a)).appUrl ?? getAppUrl();
  const message = threadDm({
    comments: comments.map((c) => ({
      author: c.authorKind === 'agent' ? productName : (c.email ?? 'Someone'),
      content: mentionsAsText(c.content),
      isReply: c.parentId !== null,
    })),
    title,
    url: `${appUrl}${await commentPath(latest, sessionId, orgId)}`,
    productName,
  });
  // A user ID as `channel` opens the bot DM (needs im:write).
  await slack.postMessage({ channel: slackUserId, ...message });
  return true;
}
