import type { scheduledQueries, scheduledQueryChecks } from '@/lib/db/schema';

export type JobRow = typeof scheduledQueries.$inferSelect;
export type CheckRow = typeof scheduledQueryChecks.$inferSelect;
export type ResolvedCheckConfig = JobRow & { checkId: string | null; checkLabel: string | null };

/** Fields a check owns; the job row mirrors them for legacy readers. */
export const CHECK_FIELDS = [
  'sqlQuery',
  'thresholdEnabled',
  'thresholdMetric',
  'thresholdColumn',
  'thresholdOperator',
  'thresholdValue',
  'alertMessage',
  'cronExpression',
  'scheduleLabel',
  'timezone',
] as const;
export type CheckField = (typeof CHECK_FIELDS)[number];

export const MIRROR_FIELDS = [...CHECK_FIELDS, 'nextRunAt', 'lastRunAt'] as const;

/** The job's config with the check's fields laid over it. Soft-deleted checks still resolve. */
export function resolveCheckConfig(job: JobRow, check: CheckRow | null, checkCount: number): ResolvedCheckConfig {
  if (!check) return { ...job, checkId: null, checkLabel: null };
  const resolved: ResolvedCheckConfig = { ...job, checkId: check.id, checkLabel: check.label };
  for (const f of CHECK_FIELDS) (resolved as Record<string, unknown>)[f] = check[f];
  if (checkCount > 1) resolved.name = `${job.name} · ${check.label}`;
  return resolved;
}

/** The job columns that mirror a check. */
export function jobMirrorOf(check: Pick<CheckRow, (typeof MIRROR_FIELDS)[number]>): Pick<JobRow, (typeof MIRROR_FIELDS)[number]> {
  return Object.fromEntries(MIRROR_FIELDS.map((f) => [f, check[f]])) as Pick<JobRow, (typeof MIRROR_FIELDS)[number]>;
}

function same(a: unknown, b: unknown): boolean {
  if (a instanceof Date && b instanceof Date) return a.getTime() === b.getTime();
  return a === b;
}

/** MIRROR_FIELDS where the job differs from the check, as values to write onto the check; null when in sync. */
export function mirrorDiff(job: JobRow, check: CheckRow): Partial<CheckRow> | null {
  const diff: Record<string, unknown> = {};
  for (const f of MIRROR_FIELDS) if (!same(job[f], check[f])) diff[f] = job[f];
  return Object.keys(diff).length ? (diff as Partial<CheckRow>) : null;
}
