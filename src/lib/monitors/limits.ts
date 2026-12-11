export const MONITOR_LIMITS = {
  perUser: 3,
  perOrg: 10,
  maxSlots: 14,
  maxDays: 90,
  minGapMinutes: 1440,
  clockToleranceMinutes: 60,
  runsAtOncePerOrg: 3,
  unreadBeforePause: 3,
  lateAfterMinutes: 60,
} as const;

export function monitorsEnabled(env: Record<string, string | undefined> = process.env): boolean {
  return env.CHAT_MONITORS_ENABLED === 'true';
}
