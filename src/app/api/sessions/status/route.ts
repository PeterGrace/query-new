import { NextRequest, NextResponse } from 'next/server';
import { and, eq, exists, gt, gte, inArray, lt, or, sql, type SQL } from 'drizzle-orm';
import { getAuthenticatedUser } from '@/lib/db/helpers';
import { resolveOrgId } from '@/lib/orgs/context';
import { db } from '@/lib/db';
import { sessionMembers, sessions } from '@/lib/db/schema';
import { isUuid } from '@/lib/paper/ids';
import { parseLabelFilter, sessionHasAllLabels } from '@/lib/labels/queries';
import { getSessionStatuses, listedSessionsWhere, NO_STATUS } from '@/lib/sessions/status';

/** The panel's page plus the pins added beyond it (GET /api/sessions). */
const MAX_IDS = 200;

function isTime(value: string | null): boolean {
  return value === null || (value.length <= 40 && Number.isFinite(Date.parse(value)));
}

/**
 * GET /api/sessions/status — status for the history panel's visible IDs.
 * A one-row existence check for sessions newer than the page head (or, for an
 * empty list, any session), under the panel's label filter, or shared with the
 * user since the list was read (`since`), triggers a list refresh when Slack,
 * MCP, a schedule or an invite adds a conversation.
 */
export async function GET(request: NextRequest) {
  const user = await getAuthenticatedUser();
  if (!user) {
    return NextResponse.json({ error: 'Unauthorized' }, { status: 401 });
  }
  const orgId = await resolveOrgId(user);

  const { searchParams } = new URL(request.url);
  const ids = searchParams.get('ids')?.split(',') ?? [];
  const updatedAt = searchParams.get('updatedAt');
  const headId = searchParams.get('headId');
  const since = searchParams.get('since');
  const labelIds = parseLabelFilter(searchParams.get('labels'));
  if (ids.length > MAX_IDS || ids.some((id) => !isUuid(id)) ||
    (updatedAt !== null && (!headId || !isUuid(headId) || !isTime(updatedAt))) ||
    (updatedAt === null && headId !== null) || !isTime(since) || labelIds.length > 100) {
    return NextResponse.json({ error: 'Invalid status page' }, { status: 400 });
  }

  const rows = ids.length ? await db
    .select({ id: sessions.id, title: sessions.title, updatedAt: sessions.updatedAt })
    .from(sessions)
    .where(listedSessionsWhere(user.id, orgId, inArray(sessions.id, ids)))
    .limit(MAX_IDS) : [];
  const statuses = await getSessionStatuses(rows.map((s) => s.id), user.id, orgId);

  const newerWhen: SQL[] = [];
  if (updatedAt && headId) {
    // The head's time came through JSON in milliseconds while Postgres keeps
    // microseconds, so "newer" starts at the next millisecond, and within the
    // head's millisecond the list's descending id tie-breaker decides.
    const from = new Date(updatedAt);
    const to = new Date(from.getTime() + 1);
    newerWhen.push(gte(sessions.updatedAt, to), and(gte(sessions.updatedAt, from), lt(sessions.updatedAt, to), gt(sessions.id, headId))!);
  } else if (ids.length === 0) {
    // An empty list: any listed session is new.
    newerWhen.push(sql`true`);
  }
  if (since) {
    // Sharing an old session doesn't touch its updated_at.
    newerWhen.push(exists(db.select({ one: sql`1` }).from(sessionMembers).where(and(
      eq(sessionMembers.sessionId, sessions.id),
      eq(sessionMembers.userId, user.id),
      gt(sessionMembers.invitedAt, new Date(since)),
    ))));
  }
  const [newer] = newerWhen.length ? await db
    .select({ id: sessions.id })
    .from(sessions)
    .where(listedSessionsWhere(user.id, orgId, labelIds.length ? sessionHasAllLabels(labelIds) : undefined, or(...newerWhen)))
    .limit(1) : [];

  return NextResponse.json({
    hasNewer: Boolean(newer),
    sessions: rows.map((s) => ({
      id: s.id,
      title: s.title,
      updated_at: s.updatedAt,
      ...(statuses.get(s.id) ?? NO_STATUS),
    })),
  });
}
