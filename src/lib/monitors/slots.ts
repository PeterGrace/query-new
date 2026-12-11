import { computeNextRun, isValidCron } from '@/lib/scheduler/cron-utils';
import { MONITOR_LIMITS } from './limits';

export type PlannedSchedule = { ok: true; slots: Date[] } | { ok: false; error: string };

const MINUTE_MS = 60_000;

function wallClock(tz: string, d: Date): string {
  return new Intl.DateTimeFormat('en-US', { timeZone: tz, hourCycle: 'h23', hour: 'numeric', minute: 'numeric' }).format(d);
}

export function planSlots(input: { cronExpression: string; timezone: string; from: Date; endsAt: Date }): PlannedSchedule {
  const { cronExpression, timezone, from, endsAt } = input;
  const { maxSlots, maxDays, minGapMinutes, clockToleranceMinutes } = MONITOR_LIMITS;

  if (!isValidCron(cronExpression)) return { ok: false, error: 'Invalid cron expression' };
  if (endsAt.getTime() - from.getTime() > maxDays * 24 * 60 * MINUTE_MS) {
    return { ok: false, error: `A monitor can run for at most ${maxDays} days` };
  }

  const slots: Date[] = [];
  try {
    let after = from;
    while (slots.length <= maxSlots) {
      const next = computeNextRun(cronExpression, timezone, after);
      if (next.getTime() >= endsAt.getTime()) break;
      after = next;
      const prev = slots[slots.length - 1];
      if (prev) {
        const gapMin = (next.getTime() - prev.getTime()) / MINUTE_MS;
        if (gapMin < minGapMinutes - clockToleranceMinutes) {
          // A fall-back repeat shows the same wall-clock time twice: drop it.
          if (wallClock(timezone, prev) === wallClock(timezone, next)) continue;
          return { ok: false, error: 'Slots must be at least a day apart' };
        }
      }
      slots.push(next);
    }
  } catch {
    return { ok: false, error: 'Could not compute slots for this schedule' };
  }

  if (slots.length === 0) return { ok: false, error: 'No slot falls before the end date' };
  if (slots.length > maxSlots) return { ok: false, error: `A monitor can have at most ${maxSlots} slots` };
  return { ok: true, slots };
}
