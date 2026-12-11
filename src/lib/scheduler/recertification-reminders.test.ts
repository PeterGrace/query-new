import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { PgDialect } from 'drizzle-orm/pg-core';
import type { SQL } from 'drizzle-orm';

/**
 * The reminder pass over a fake DB: the distinct select returns the orgs of
 * the queued certified dashboards, the select returns those of the org its
 * WHERE asks for, and the notifications "table" refuses an id it already
 * holds, as the primary key does.
 */

const dialect = new PgDialect();
interface Row { id: string; orgId: string; title: string; userId: string; certifiedAt: Date | null }
const fake = vi.hoisted(() => ({
  due: [] as Row[],
  orgFilters: [] as unknown[][],
  notifications: new Map<string, Record<string, unknown>>(),
  notified: [] as { sql: string; params: unknown[] }[],
}));

vi.mock('@/lib/db', () => ({
  db: {
    selectDistinct: () => ({
      from: () => ({
        where: async () => [...new Set(fake.due.map((r) => r.orgId))].map((orgId) => ({ orgId })),
      }),
    }),
    select: () => ({
      from: () => ({
        // Only the org's rows, found by the org id among the WHERE's params.
        where: async (where: SQL) => {
          const { params } = dialect.sqlToQuery(where);
          fake.orgFilters.push(params);
          return fake.due.filter((r) => params.includes(r.orgId));
        },
      }),
    }),
    insert: () => ({
      values: (row: Record<string, unknown>) => ({
        onConflictDoNothing: () => ({
          returning: async () => {
            const id = row.id as string;
            if (fake.notifications.has(id)) return [];
            fake.notifications.set(id, row);
            return [{ id }];
          },
        }),
      }),
    }),
    execute: async (query: SQL) => {
      const { sql, params } = dialect.sqlToQuery(query);
      fake.notified.push({ sql, params });
    },
  },
}));
const orgSection = vi.hoisted(() => ({ value: undefined as unknown, byOrg: new Map<string, unknown>() }));
vi.mock('@/lib/org-config/current', () => ({
  getOrgSection: async (orgId: string) => {
    const value = orgSection.byOrg.has(orgId) ? orgSection.byOrg.get(orgId) : orgSection.value;
    if (value instanceof Error) throw value;
    return value;
  },
}));

const { sendRecertificationReminders, RECERTIFICATION_REMINDER_TYPE } = await import('./recertification-reminders');
const { reminderNotificationId } = await import('@/lib/dashboards/recertification');
const { OrgConfigError } = await import('@/lib/org-config/loader');

const NOW = new Date('2026-11-07T15:00:00.000Z');
const CERTIFIED = new Date('2026-07-01T00:00:00.000Z');
const OWNED: Row = { id: 'd1', orgId: 'org-1', title: 'Revenue', userId: 'owner-1', certifiedAt: CERTIFIED };
const DAY_MS = 24 * 60 * 60 * 1000;
const idFor = (row: Row, cycle: number, afterDays = 90) =>
  reminderNotificationId({ dashboardId: row.id, userId: row.userId, certifiedAt: CERTIFIED, afterDays, cycle });

beforeEach(() => {
  fake.due = [OWNED];
  fake.orgFilters = [];
  fake.notifications.clear();
  fake.notified = [];
  orgSection.value = { settings: { dashboardRecertifyAfterDays: 90 } };
  orgSection.byOrg.clear();
});

afterEach(() => {
  vi.restoreAllMocks();
});

describe('sendRecertificationReminders', () => {
  it('reminds the owner of a dashboard whose certification has come due', async () => {
    expect(await sendRecertificationReminders(NOW)).toBe(1);
    expect(fake.notifications.get(idFor(OWNED, 1))).toMatchObject({
      orgId: 'org-1',
      userId: 'owner-1',
      type: RECERTIFICATION_REMINDER_TYPE,
      title: 'Re-certify "Revenue"',
      isRead: false,
    });
  });

  it('says in the reminder when the dashboard was certified and the period', async () => {
    await sendRecertificationReminders(NOW);
    expect(String(fake.notifications.get(idFor(OWNED, 1))?.body)).toContain('Certified on 2026-07-01, more than 90 days ago');
  });

  it("pushes the reminder to the owner's bell", async () => {
    await sendRecertificationReminders(NOW);
    expect(fake.notified).toEqual([
      { sql: "SELECT pg_notify('user_notifications', $1)", params: [`owner-1:${idFor(OWNED, 1)}`] },
    ]);
  });

  it('sends nothing for a certification that has not come due yet', async () => {
    // The fake select ignores the WHERE, so this is the guard behind it.
    fake.due = [OWNED, { id: 'd2', orgId: 'org-1', title: 'Churn', userId: 'owner-2', certifiedAt: new Date('2026-10-01T00:00:00.000Z') }];
    expect(await sendRecertificationReminders(NOW)).toBe(1);
    expect([...fake.notifications.values()].map((n) => n.userId)).toEqual(['owner-1']);
  });

  it('sends nothing the second time in the same period', async () => {
    await sendRecertificationReminders(NOW);
    fake.notified = [];
    expect(await sendRecertificationReminders(NOW)).toBe(0);
    expect(fake.notified).toEqual([]);
    expect(fake.notifications.size).toBe(1);
  });

  it('reminds again once another period has passed', async () => {
    await sendRecertificationReminders(NOW);
    expect(await sendRecertificationReminders(new Date(NOW.getTime() + 90 * DAY_MS))).toBe(1);
    expect(fake.notifications.has(idFor(OWNED, 2))).toBe(true);
  });

  it('reminds a new owner in the cycle the previous owner was reminded in', async () => {
    await sendRecertificationReminders(NOW);
    fake.due = [{ ...OWNED, userId: 'owner-2' }];
    expect(await sendRecertificationReminders(NOW)).toBe(1);
  });

  it('reminds again when the org changes the period, though the cycle number was used before', async () => {
    // Cycle 2 went out under 30 days (day 61); under 60 days, day 129 is cycle 2 again.
    orgSection.value = { settings: { dashboardRecertifyAfterDays: 30 } };
    await sendRecertificationReminders(new Date(CERTIFIED.getTime() + 61 * DAY_MS));
    orgSection.value = { settings: { dashboardRecertifyAfterDays: 60 } };
    expect(await sendRecertificationReminders(new Date(CERTIFIED.getTime() + 129 * DAY_MS))).toBe(1);
  });

  it("files each reminder in its dashboard's org, under that org's period", async () => {
    const other: Row = { id: 'd3', orgId: 'org-2', title: 'Pipeline', userId: 'owner-3', certifiedAt: CERTIFIED };
    fake.due = [OWNED, other];
    orgSection.byOrg.set('org-2', { settings: { dashboardRecertifyAfterDays: 30 } });
    expect(await sendRecertificationReminders(NOW)).toBe(2);
    expect(fake.notifications.get(idFor(OWNED, 1))).toMatchObject({ orgId: 'org-1', userId: 'owner-1' });
    // 129 days in, under 30 days: cycle 4.
    expect(fake.notifications.get(idFor(other, 4, 30))).toMatchObject({ orgId: 'org-2', userId: 'owner-3' });
  });

  it('queries each org for its own due certifications', async () => {
    fake.due = [OWNED, { ...OWNED, id: 'd3', orgId: 'org-2' }];
    await sendRecertificationReminders(NOW);
    expect(fake.orgFilters.map((params) => params[0])).toEqual(['org-1', 'org-2']);
  });

  it('skips an org that turned re-certification off, and still reminds the others', async () => {
    fake.due = [OWNED, { ...OWNED, id: 'd3', orgId: 'org-2', userId: 'owner-3' }];
    orgSection.byOrg.set('org-2', { settings: { dashboardRecertifyAfterDays: 0 } });
    expect(await sendRecertificationReminders(NOW)).toBe(1);
    expect([...fake.notifications.values()].map((n) => n.orgId)).toEqual(['org-1']);
  });

  it("still reminds the other orgs when one org's config can't be read, then rejects so the pass is retried", async () => {
    vi.spyOn(console, 'error').mockImplementation(() => {});
    fake.due = [{ ...OWNED, id: 'd3', orgId: 'org-2' }, OWNED];
    orgSection.byOrg.set('org-2', new Error('connection refused'));
    await expect(sendRecertificationReminders(NOW)).rejects.toThrow('connection refused');
    expect([...fake.notifications.values()].map((n) => n.orgId)).toEqual(['org-1']);
  });

  it('does nothing while no org config is saved', async () => {
    orgSection.value = undefined;
    expect(await sendRecertificationReminders(NOW)).toBe(0);
    expect(fake.notifications.size).toBe(0);
  });

  it('does nothing when the org turned re-certification off', async () => {
    orgSection.value = { settings: { dashboardRecertifyAfterDays: 0 } };
    expect(await sendRecertificationReminders(NOW)).toBe(0);
    expect(fake.notifications.size).toBe(0);
  });

  it('does nothing while the stored org section is invalid', async () => {
    vi.spyOn(console, 'warn').mockImplementation(() => {});
    orgSection.value = new OrgConfigError([{ file: 'org.yaml', path: 'settings', message: 'bad' }]);
    expect(await sendRecertificationReminders(NOW)).toBe(0);
    expect(fake.notifications.size).toBe(0);
  });

  it('logs that reminders are off while the stored org section is invalid', async () => {
    const warn = vi.spyOn(console, 'warn').mockImplementation(() => {});
    orgSection.value = new OrgConfigError([{ file: 'org.yaml', path: 'settings', message: 'bad' }]);
    await sendRecertificationReminders(NOW);
    expect(warn).toHaveBeenCalledExactlyOnceWith(expect.stringContaining('Re-certification reminders are off'));
  });
});
