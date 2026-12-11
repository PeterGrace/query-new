import { and, eq, gt, isNull, or } from 'drizzle-orm';
import { db } from '@/lib/db';
import { artifacts, messages, profiles, sessions, shareLinks } from '@/lib/db/schema';
import { orgActiveCondition } from '@/lib/orgs/status';
import { getSessionAccess } from './access';

export interface CommentTarget {
  artifactId?: string | null;
  messageId?: string | null;
  /**
   * The /share link the caller opened the panels from, if any. Taken as sent
   * (query param or JSON body), so anything but a UUID string is ignored.
   */
  shareId?: unknown;
}

const UUID_RE = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;

async function sessionOf(table: typeof artifacts | typeof messages, id: string): Promise<string | null> {
  const [row] = await db.select({ sessionId: table.sessionId }).from(table).where(eq(table.id, id));
  return row?.sessionId ?? null;
}

/** As GET /api/share: live link, active org and active creator who still owns the session. */
async function isLiveShareLink(shareId: string, sessionId: string): Promise<boolean> {
  const [link] = await db
    .select({ id: shareLinks.id })
    .from(shareLinks)
    .innerJoin(sessions, eq(sessions.id, shareLinks.sessionId))
    .innerJoin(profiles, eq(profiles.id, shareLinks.createdBy))
    .where(
      and(
        eq(shareLinks.id, shareId),
        eq(shareLinks.sessionId, sessionId),
        eq(shareLinks.isActive, true),
        isNull(profiles.disabledAt),
        isNull(profiles.removedAt),
        eq(sessions.userId, shareLinks.createdBy),
        or(isNull(shareLinks.expiresAt), gt(shareLinks.expiresAt, new Date())),
        orgActiveCondition(sessions.orgId),
      ),
    )
    .limit(1);
  return !!link;
}

/**
 * Whether the user may see, and so comment and react on, the session every
 * given id points into: canView in the org they act in, or presenting a live
 * share link to it (the /share page shows the message and artifact panels to
 * signed-in link holders). This matches the session view policy rather than
 * tightening it: with sessionsDefaultVisibility 'org', canView admits any
 * signed-in user, and a live link admits from any org, as GET /api/share
 * opens its session from any org. The link itself is required, not just its
 * existence, so a session canView refuses stays closed to people who only
 * learnt an id. Comments and reactions hang off a message or an artifact and
 * are only as private as its session; without this, anyone signed in could
 * read and post on another user's private chat by id. Both ids are checked
 * when both are given, since the row stores both and is listed under either.
 */
export async function canViewCommentTarget(target: CommentTarget, userId: string, orgId: string): Promise<boolean> {
  const lookups: Promise<string | null>[] = [];
  if (target.artifactId) lookups.push(sessionOf(artifacts, target.artifactId));
  if (target.messageId) lookups.push(sessionOf(messages, target.messageId));
  if (lookups.length === 0) return false;
  const shareId = typeof target.shareId === 'string' && UUID_RE.test(target.shareId) ? target.shareId : null;
  for (const sessionId of await Promise.all(lookups)) {
    if (!sessionId) return false;
    if ((await getSessionAccess(sessionId, userId, orgId))?.canView) continue;
    if (!shareId || !(await isLiveShareLink(shareId, sessionId))) return false;
  }
  return true;
}
