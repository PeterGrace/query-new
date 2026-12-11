import { describe, expect, it } from 'vitest';
import { planSlots } from './slots';

const iso = (slots: Date[]) => slots.map((d) => d.toISOString());
const d = (s: string) => new Date(s);

describe('planSlots', () => {
  it('plans daily slots from the next occurrence', () => {
    const r = planSlots({ cronExpression: '0 9 * * *', timezone: 'America/New_York', from: d('2026-12-08T12:00:00Z'), endsAt: d('2026-12-13T23:00:00Z') });
    expect(r.ok).toBe(true);
    if (!r.ok) return;
    expect(r.slots).toHaveLength(6);
    expect(r.slots[0].toISOString()).toBe('2026-12-08T14:00:00.000Z');
  });

  it('keeps local time across spring-forward', () => {
    const r = planSlots({ cronExpression: '0 9 * * *', timezone: 'America/New_York', from: d('2027-03-12T15:00:00Z'), endsAt: d('2027-03-16T00:00:00Z') });
    expect(r.ok).toBe(true);
    if (!r.ok) return;
    expect(iso(r.slots)).toEqual(['2027-03-13T14:00:00.000Z', '2027-03-14T13:00:00.000Z', '2027-03-15T13:00:00.000Z']);
  });

  it('drops the repeated hour on fall-back', () => {
    const r = planSlots({ cronExpression: '30 1 * * *', timezone: 'America/New_York', from: d('2026-10-31T12:00:00Z'), endsAt: d('2026-11-03T12:00:00Z') });
    expect(r.ok).toBe(true);
    if (!r.ok) return;
    expect(iso(r.slots)).not.toContain('2026-11-01T06:30:00.000Z');
    expect(iso(r.slots)).toContain('2026-11-01T05:30:00.000Z');
    expect(iso(r.slots)).toContain('2026-11-02T06:30:00.000Z');
  });

  it('refuses slots less than a day apart', () => {
    const r = planSlots({ cronExpression: '0 */12 * * *', timezone: 'UTC', from: d('2026-12-08T00:00:00Z'), endsAt: d('2026-12-12T00:00:00Z') });
    expect(r).toMatchObject({ ok: false });
    if (!r.ok) expect(r.error).toContain('a day apart');
  });

  it('refuses more than 14 slots', () => {
    const r = planSlots({ cronExpression: '0 9 * * *', timezone: 'UTC', from: d('2026-12-08T00:00:00Z'), endsAt: d('2026-12-23T12:00:00Z') });
    expect(r.ok).toBe(false);
    if (!r.ok) expect(r.error).toContain('14');
  });

  it('refuses a window over 90 days', () => {
    const from = d('2026-12-08T00:00:00Z');
    const r = planSlots({ cronExpression: '0 9 1 * *', timezone: 'UTC', from, endsAt: new Date(from.getTime() + 91 * 86_400_000) });
    expect(r.ok).toBe(false);
    if (!r.ok) expect(r.error).toContain('90 days');
  });

  it('accepts a single slot', () => {
    const r = planSlots({ cronExpression: '0 9 * * *', timezone: 'UTC', from: d('2026-12-08T10:00:00Z'), endsAt: d('2026-12-09T20:00:00Z') });
    expect(r.ok).toBe(true);
    if (r.ok) expect(r.slots).toHaveLength(1);
  });

  it('accepts exactly 14 slots', () => {
    const r = planSlots({ cronExpression: '0 9 * * *', timezone: 'UTC', from: d('2026-12-08T00:00:00Z'), endsAt: d('2026-12-21T12:00:00Z') });
    expect(r.ok).toBe(true);
    if (r.ok) expect(r.slots).toHaveLength(14);
  });

  it('accepts a window of exactly 90 days', () => {
    const from = d('2026-12-08T00:00:00Z');
    const r = planSlots({ cronExpression: '0 9 1 * *', timezone: 'UTC', from, endsAt: new Date(from.getTime() + 90 * 86_400_000) });
    expect(r.ok).toBe(true);
  });

  it('refuses when no slot falls before endsAt', () => {
    const r = planSlots({ cronExpression: '0 9 * * *', timezone: 'UTC', from: d('2026-12-08T10:00:00Z'), endsAt: d('2026-12-09T08:00:00Z') });
    expect(r.ok).toBe(false);
    if (!r.ok) expect(r.error).toBe('No slot falls before the end date');
  });

  it('refuses an invalid cron', () => {
    const r = planSlots({ cronExpression: 'nope', timezone: 'UTC', from: d('2026-12-08T10:00:00Z'), endsAt: d('2026-12-09T20:00:00Z') });
    expect(r.ok).toBe(false);
    if (!r.ok) expect(r.error).toBe('Invalid cron expression');
  });
});
