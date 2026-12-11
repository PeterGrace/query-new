import { and, eq, inArray, isNull } from 'drizzle-orm';
import { getAppUrl } from '@/lib/app-url';
import { db } from '@/lib/db';
import { notifications, profiles, SINGLE_ORG_ID } from '@/lib/db/schema';
import { sendEmail, sendErrorCode } from '@/lib/email/send';
import { getEmailStatus } from '@/lib/email/settings';
import { orgMemberCondition, orgMembershipRowCondition } from '@/lib/orgs/membership';
import { notificationEmail } from '@/lib/email/templates';
import { notificationLink } from './link';

/**
 * Emails new notifications to the recipients who turned email on in the
 * notifications panel (profiles.email_notifications), when the org has a
 * sender. Called next to each notification's live push. Never throws: a
 * notification is delivered in the app whether or not its email goes out, and
 * each failure is logged without the recipient's address.
 */
export async function emailNotifications(orgId: string, notificationIds: string[]): Promise<void> {
  if (notificationIds.length === 0) return;
  try {
    const rows = await db
      .select({
        id: notifications.id,
        title: notifications.title,
        body: notifications.body,
        link: notifications.link,
        scheduledQueryId: notifications.scheduledQueryId,
        email: profiles.email,
      })
      .from(notifications)
      .innerJoin(profiles, eq(profiles.id, notifications.userId))
      .where(
        and(
          inArray(notifications.id, notificationIds),
          eq(notifications.orgId, orgId),
          eq(profiles.emailNotifications, true),
          isNull(profiles.disabledAt),
          // Still in the org: someone removed while a scheduled run was in flight gets no email of it.
          // Only the deployment's org reads its sign-in policy (as canRunScheduledQuery does), so
          // another org's emails don't fail when that policy can't be read.
          orgId === SINGLE_ORG_ID
            ? await orgMemberCondition(profiles.id, notifications.orgId)
            : orgMembershipRowCondition(profiles.id, notifications.orgId),
        ),
      );
    const recipients = rows.filter((r): r is typeof r & { email: string } => !!r.email);
    if (recipients.length === 0) return;
    if (!(await getEmailStatus(orgId)).configured) return;

    for (const n of recipients) {
      const path = notificationLink(n);
      await sendEmail(orgId, n.email, notificationEmail({ title: n.title, body: n.body, url: path ? `${getAppUrl()}${path}` : null })).catch(
        (err) => console.error(`[notifications] email for notification ${n.id} not sent: ${sendErrorCode(err)}`),
      );
    }
  } catch (err) {
    console.error(`[notifications] emails not sent: ${err instanceof Error ? err.message : String(err)}`);
  }
}
