import { and, inArray, isNull, sql } from 'drizzle-orm';
import { db } from '@/lib/db';
import { notifications, profiles } from '@/lib/db/schema';
import { getSessionAccess } from '@/lib/sessions/access';
import type { SlackClient } from '@/lib/slack/client';
import { getSlackClient } from '@/lib/slack/credentials';
import { escapeMrkdwn, SECTION_TEXT_MAX } from '@/lib/slack/mrkdwn';
import { getAppUrl } from '@/lib/app-url';
import { getBranding } from '@/lib/org-config/get-branding';
import { emailNotifications } from '@/lib/notifications/email';
import { isOrgMember } from '@/lib/orgs/membership';
import { excerpt, quoteMrkdwn } from './format';
import { mentionsAsText, parseMentions } from './mentions';
import { commentPath, commentSessionId } from './target';

export interface MentionedComment {
  id: string;
  artifactId: string | null;
  messageId: string | null;
  paperId?: string | null;
  /** A reply's thread, for a paper comment's link. */
  parentId?: string | null;
  content: string;
}

/**
 * Notifies the people a comment @mentions: an in-app notification, and a Slack
 * DM when Slack is configured. On an edit, only mentions the edit added, and
 * never twice for the same comment (removing and re-adding a mention is quiet):
 * the uq_notifications_comment_mention index drops a repeat insert, so
 * overlapping edits can't both notify either.
 *
 * Nobody hears about a session they can't open: each recipient must belong to
 * `orgId`, the org the comment was posted in, and pass
 * getSessionAccess(...).canView there, and so must the author (so a comment on
 * a session its author can't see notifies no one). Membership is checked on its
 * own because canView admits anyone signed in to a public or org-visible
 * session, whatever their org. The author, unknown emails and disabled
 * profiles are skipped. The Slack DM goes through `orgId`'s own Slack app, so
 * only for an org that has one (as in src/lib/slack/notify-run.ts).
 *
 * Never throws: a failed notification must not fail the comment.
 */
export async function notifyCommentMentions({
  comment,
  author,
  orgId,
  previousContent,
  appUrl,
}: {
  comment: MentionedComment;
  author: { id: string; email: string };
  orgId: string;
  previousContent?: string;
  /** The host the comment was posted on (a preview's own); the Slack DM links there. Default getAppUrl(). */
  appUrl?: string;
}): Promise<void> {
  try {
    // Uncapped: a mention past the cap in the old text was already there, not added.
    const before = new Set(parseMentions(previousContent ?? '', Infinity));
    const authorEmail = author.email.toLowerCase();
    const emails = parseMentions(comment.content).filter((e) => !before.has(e) && e !== authorEmail);
    if (emails.length === 0) return;

    const sessionId = await commentSessionId(comment);
    if (!sessionId) return;
    const authorAccess = await getSessionAccess(sessionId, author.id, orgId);
    if (!authorAccess?.canView) return;

    const candidates = await db
      .select({ id: profiles.id, email: profiles.email })
      .from(profiles)
      .where(and(inArray(sql`lower(${profiles.email})`, emails), isNull(profiles.disabledAt)));

    const recipients: { id: string; email: string }[] = [];
    for (const candidate of candidates) {
      if (!candidate.email || candidate.id === author.id) continue;
      if (!(await isOrgMember(candidate.id, orgId))) continue;
      if ((await getSessionAccess(sessionId, candidate.id, orgId))?.canView) {
        recipients.push({ id: candidate.id, email: candidate.email });
      }
    }
    if (recipients.length === 0) return;

    const link = await commentPath(comment, sessionId, orgId);
    const sessionTitle = authorAccess.title || 'Untitled conversation';
    const text = excerpt(mentionsAsText(comment.content));

    const inserted = await db
      .insert(notifications)
      .values(
        recipients.map((r) => ({
          orgId,
          userId: r.id,
          type: 'comment_mention',
          title: `${author.email} mentioned you`,
          body: `On "${sessionTitle}": ${text}`,
          commentId: comment.id,
          link,
        })),
      )
      // Someone this comment already notified: their row exists, nothing returns.
      .onConflictDoNothing()
      .returning({ id: notifications.id, userId: notifications.userId });
    if (inserted.length === 0) return;

    await Promise.allSettled(
      inserted.map((n) => db.execute(sql`SELECT pg_notify('user_notifications', ${`${n.userId}:${n.id}`})`)),
    );
    // In parallel, so a slow mail server doesn't hold up the Slack DMs.
    await Promise.all([
      emailNotifications(orgId, inserted.map((n) => n.id)),
      (async () => {
        const slack = await getSlackClient(orgId);
        if (!slack) return;
        const newlyNotified = new Set(inserted.map((n) => n.userId));
        await sendSlackDms(
          slack,
          recipients.filter((r) => newlyNotified.has(r.id)),
          { author: author.email, sessionTitle, content: mentionsAsText(comment.content), url: `${appUrl ?? getAppUrl()}${link}`, orgId },
        );
      })(),
    ]);
  } catch (err) {
    console.error('[comments] mention notification failed (non-fatal):', err);
  }
}

async function sendSlackDms(
  slack: SlackClient,
  recipients: { email: string }[],
  { author, sessionTitle, content, url, orgId }: { author: string; sessionTitle: string; content: string; url: string; orgId: string },
): Promise<void> {
  const { productName } = await getBranding(orgId);
  const heading = `*${escapeMrkdwn(author)}* mentioned you in a comment on *${escapeMrkdwn(sessionTitle)}*:`;
  const section = `${heading}\n${quoteMrkdwn(content, SECTION_TEXT_MAX - heading.length - 1)}`;
  const results = await Promise.allSettled(
    recipients.map(async (r) => {
      const slackUserId = await slack.getSlackUserIdByEmail(r.email);
      if (!slackUserId) return;
      await slack.postMessage({
        channel: slackUserId, // a user ID as `channel` opens the bot DM (needs im:write)
        text: escapeMrkdwn(`${author} mentioned you in a comment on "${sessionTitle}"`),
        blocks: [
          {
            type: 'section',
            text: {
              type: 'mrkdwn',
              text: section,
            },
          },
          {
            type: 'context',
            elements: [{ type: 'mrkdwn', text: `<${url}|Open in ${escapeMrkdwn(productName)}>` }],
          },
        ],
      });
    }),
  );
  for (const result of results) {
    if (result.status === 'rejected') console.error('[comments] mention Slack DM failed (non-fatal):', result.reason);
  }
}
