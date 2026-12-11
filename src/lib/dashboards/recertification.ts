/**
 * When a dashboard certification comes due for re-certification: after
 * org.settings.dashboardRecertifyAfterDays (default a quarter; 0 = never;
 * never while no org config is saved, so an unconfigured install sees none of
 * it).
 * A due certification still stands; it is flagged on the dashboard, its owner
 * may renew it unchanged by running the review again once it is due, and the
 * owner is reminded in-app (src/lib/scheduler/recertification-reminders.ts).
 */
import { createHash } from 'node:crypto';
import { OrgConfigError } from '@/lib/org-config/loader';

const DAY_MS = 24 * 60 * 60 * 1000;

/**
 * The org's org.settings.dashboardRecertifyAfterDays; 0 (never due) while no org config
 * is saved, and while the stored org section is invalid: that is reported
 * where the config is edited, and shouldn't take the certify flow down too.
 * `onInvalid` lets a caller that runs rarely (the daily reminder pass) log it.
 */
export async function getRecertifyAfterDays(orgId: string, onInvalid?: (err: OrgConfigError) => void): Promise<number> {
  // Imported lazily, as in src/lib/workflow-app/visibility.ts, so the pure
  // helpers here don't pull in the DB/LISTEN client.
  const { getOrgSection } = await import('@/lib/org-config/current');
  try {
    return (await getOrgSection(orgId, 'org'))?.settings.dashboardRecertifyAfterDays ?? 0;
  } catch (err) {
    if (err instanceof OrgConfigError) {
      onInvalid?.(err);
      return 0;
    }
    throw err;
  }
}

/** When a certification made at `certifiedAt` comes due; null when certifications never do (0 days). */
export function recertificationDueAt(certifiedAt: Date, afterDays: number): Date | null {
  if (afterDays <= 0) return null;
  return new Date(certifiedAt.getTime() + afterDays * DAY_MS);
}

/** Certifications made at or before this moment are due at `now`. */
export function dueCertifiedAtCutoff(afterDays: number, now: Date): Date {
  return new Date(now.getTime() - afterDays * DAY_MS);
}

export function isRecertificationDue(certifiedAt: Date | null, afterDays: number, now: Date): boolean {
  const dueAt = certifiedAt && recertificationDueAt(certifiedAt, afterDays);
  return !!dueAt && dueAt.getTime() <= now.getTime();
}

/**
 * How many full periods the certification has been held: 0 before it comes
 * due, 1 from then, 2 one period later, and so on. Each one earns its owner
 * one reminder.
 */
export function reminderCycle(certifiedAt: Date, afterDays: number, now: Date): number {
  if (afterDays <= 0) return 0;
  return Math.max(0, Math.floor((now.getTime() - certifiedAt.getTime()) / (afterDays * DAY_MS)));
}

/**
 * The reminder's notification id, derived from the certification, its
 * recipient, the period and the cycle, so inserting it again (a second
 * replica, a restart, the next day's pass) is a no-op. A new certification has
 * a new certifiedAt, so it starts over; so does a new owner (the old owner's
 * row would otherwise block theirs) and a changed period (whose cycle numbers
 * mean other days). Shaped as a UUID (version 8: custom), which is all the
 * column needs.
 */
export function reminderNotificationId(reminder: {
  dashboardId: string;
  userId: string;
  certifiedAt: Date;
  afterDays: number;
  cycle: number;
}): string {
  const { dashboardId, userId, certifiedAt, afterDays, cycle } = reminder;
  const hex = createHash('sha256')
    .update(`certification-reminder:${dashboardId}:${userId}:${certifiedAt.toISOString()}:${afterDays}:${cycle}`)
    .digest('hex');
  const variant = ((parseInt(hex[16], 16) & 0x3) | 0x8).toString(16);
  return `${hex.slice(0, 8)}-${hex.slice(8, 12)}-8${hex.slice(13, 16)}-${variant}${hex.slice(17, 20)}-${hex.slice(20, 32)}`;
}
