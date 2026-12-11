import { NextRequest, NextResponse } from 'next/server';
import { z } from 'zod';
import { getAuthenticatedUser } from '@/lib/db/helpers';
import { resolveOrgId } from '@/lib/orgs/context';
import { db } from '@/lib/db';
import { notifications } from '@/lib/db/schema';
import { and, count, eq, inArray, isNull, sql } from 'drizzle-orm';

const PatchSchema = z.strictObject({ ids: z.array(z.uuid()).min(1).max(100) });

/**
 * The panel's "Clear all": archives and marks read only the loaded IDs.
 * Unseen notifications stay in the inbox, even with the same creation time.
 * Answers the unread count left.
 */
export async function PATCH(request: NextRequest) {
  const user = await getAuthenticatedUser();
  if (!user) return NextResponse.json({ error: 'Unauthorized' }, { status: 401 });
  const orgId = await resolveOrgId(user);

  const body = PatchSchema.safeParse(await request.json().catch(() => null));
  if (!body.success) return NextResponse.json({ error: 'Invalid request body' }, { status: 400 });

  const unreadCount = await db.transaction(async (tx) => {
    const updated = await tx
      .update(notifications)
      .set({ archivedAt: new Date(), isRead: true })
      .where(
        and(
          eq(notifications.userId, user.id),
          eq(notifications.orgId, orgId),
          isNull(notifications.archivedAt),
          inArray(notifications.id, body.data.ids),
        ),
      )
      .returning({ id: notifications.id });

    // Delivered after commit: other clients refresh their count and invalidate the inbox cache.
    if (updated.length > 0) {
      await tx.execute(sql`SELECT pg_notify('user_notifications', ${`${user.id}:${updated[0].id}`})`);
    }

    const [{ value }] = await tx
      .select({ value: count() })
      .from(notifications)
      .where(and(eq(notifications.userId, user.id), eq(notifications.orgId, orgId), eq(notifications.isRead, false)));
    return Number(value);
  });

  return NextResponse.json({ unreadCount });
}
