import { beforeEach, describe, expect, it, vi } from 'vitest';

const orgSection = vi.hoisted(() => ({ value: undefined as unknown, readFor: [] as string[] }));
vi.mock('@/lib/org-config/current', () => ({
  getOrgSection: async (orgId: string) => {
    orgSection.readFor.push(orgId);
    if (orgSection.value instanceof Error) throw orgSection.value;
    return orgSection.value;
  },
}));
const { OrgConfigError } = await import('@/lib/org-config/loader');

const {
  dueCertifiedAtCutoff,
  getRecertifyAfterDays,
  isRecertificationDue,
  recertificationDueAt,
  reminderCycle,
  reminderNotificationId,
} = await import('./recertification');

const CERTIFIED = new Date('2026-01-01T00:00:00.000Z');
const day = (n: number) => new Date(CERTIFIED.getTime() + n * 24 * 60 * 60 * 1000);

beforeEach(() => {
  orgSection.value = undefined;
  orgSection.readFor = [];
});

describe('getRecertifyAfterDays', () => {
  it('is 0 (never due) while no org config is saved', async () => {
    expect(await getRecertifyAfterDays('org-1')).toBe(0);
  });

  it('reads org.settings.dashboardRecertifyAfterDays', async () => {
    orgSection.value = { settings: { dashboardRecertifyAfterDays: 30 } };
    expect(await getRecertifyAfterDays('org-1')).toBe(30);
  });

  it("reads the given org's config", async () => {
    await getRecertifyAfterDays('org-2');
    expect(orgSection.readFor).toEqual(['org-2']);
  });

  it('is 0 (never due) while the stored org section is invalid', async () => {
    orgSection.value = new OrgConfigError([{ file: 'org.yaml', path: 'settings', message: 'bad' }]);
    expect(await getRecertifyAfterDays('org-1')).toBe(0);
  });

  it('hands the invalid org section error to the caller that asked for it', async () => {
    const invalid = new OrgConfigError([{ file: 'org.yaml', path: 'settings', message: 'bad' }]);
    orgSection.value = invalid;
    const onInvalid = vi.fn();
    await getRecertifyAfterDays('org-1', onInvalid);
    expect(onInvalid).toHaveBeenCalledExactlyOnceWith(invalid);
  });

  it('rejects when reading the org config fails for another reason', async () => {
    orgSection.value = new Error('connection refused');
    await expect(getRecertifyAfterDays('org-1')).rejects.toThrow('connection refused');
  });
});

describe('recertificationDueAt', () => {
  it('is the certification date plus the period', () => {
    expect(recertificationDueAt(CERTIFIED, 90)).toEqual(day(90));
  });

  it('is null when certifications never come due', () => {
    expect(recertificationDueAt(CERTIFIED, 0)).toBeNull();
  });
});

describe('dueCertifiedAtCutoff', () => {
  it('is one period before now', () => {
    expect(dueCertifiedAtCutoff(90, day(100))).toEqual(day(10));
  });
});

describe('isRecertificationDue', () => {
  it('turns true at the end of the period, not before', () => {
    expect(isRecertificationDue(CERTIFIED, 90, new Date(day(90).getTime() - 1))).toBe(false);
    expect(isRecertificationDue(CERTIFIED, 90, day(90))).toBe(true);
  });

  it('is false with no certification date', () => {
    expect(isRecertificationDue(null, 90, day(400))).toBe(false);
  });

  it('is false with a period of 0', () => {
    expect(isRecertificationDue(CERTIFIED, 0, day(400))).toBe(false);
  });
});

describe('reminderCycle', () => {
  it('counts the full periods the certification has been held', () => {
    expect(reminderCycle(CERTIFIED, 90, day(89))).toBe(0);
    expect(reminderCycle(CERTIFIED, 90, day(90))).toBe(1);
    expect(reminderCycle(CERTIFIED, 90, day(179))).toBe(1);
    expect(reminderCycle(CERTIFIED, 90, day(180))).toBe(2);
  });
});

describe('reminderNotificationId', () => {
  const REMINDER = { dashboardId: 'd1', userId: 'owner-1', certifiedAt: CERTIFIED, afterDays: 90, cycle: 1 };

  it('is a version 8 UUID', () => {
    expect(reminderNotificationId(REMINDER)).toMatch(/^[0-9a-f]{8}-[0-9a-f]{4}-8[0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}$/);
  });

  it('is the same for the same reminder', () => {
    expect(reminderNotificationId({ ...REMINDER })).toBe(reminderNotificationId(REMINDER));
  });

  it.each([
    ['dashboard', { dashboardId: 'd2' }],
    ['owner', { userId: 'owner-2' }],
    ['certification', { certifiedAt: day(1) }],
    ['period', { afterDays: 30 }],
    ['cycle', { cycle: 2 }],
  ])('differs for another %s', (_what, change) => {
    expect(reminderNotificationId({ ...REMINDER, ...change })).not.toBe(reminderNotificationId(REMINDER));
  });
});
