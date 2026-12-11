import type { z } from 'zod';
import { CHECK_FIELDS, jobMirrorOf, type CheckRow, type JobRow } from '@/lib/scheduler/check-config';
import { computeNextRun } from '@/lib/scheduler/cron-utils';
import { normalizeReportConfig } from '@/lib/scheduler/report-mode';
import { checkReportRule, type CheckInput, type PatchBodySchema } from '@/lib/scheduler/scheduled-query-body';

export type PatchBody = z.output<typeof PatchBodySchema>;

export type CheckWrites = {
  inserts: (CheckInput & { position: number; nextRunAt: Date })[];
  updates: { id: string; values: Partial<CheckRow> }[];
  softDeletes: string[];
  unknownIds: string[];
};

/**
 * The writes that turn a job's live checks into `input`, in its order. A check
 * keeps its `nextRunAt` unless its schedule changed.
 */
export function planCheckWrites(existing: CheckRow[], input: CheckInput[], now: Date): CheckWrites {
  const live = new Map(existing.filter((c) => !c.deletedAt).map((c) => [c.id, c]));
  const writes: CheckWrites = { inserts: [], updates: [], softDeletes: [], unknownIds: [] };
  const kept = new Set<string>();

  input.forEach((check, position) => {
    if (check.id === undefined) {
      writes.inserts.push({ ...check, position, nextRunAt: nextRun(check.cronExpression, check.timezone, now) });
      return;
    }
    const row = live.get(check.id);
    if (!row) {
      writes.unknownIds.push(check.id);
      return;
    }
    kept.add(row.id);
    const values: Record<string, unknown> = { label: check.label, position };
    for (const f of CHECK_FIELDS) values[f] = check[f];
    if (check.cronExpression !== row.cronExpression || check.timezone !== row.timezone) {
      values.nextRunAt = nextRun(check.cronExpression, check.timezone, now);
    }
    writes.updates.push({ id: row.id, values: values as Partial<CheckRow> });
  });

  for (const id of live.keys()) if (!kept.has(id)) writes.softDeletes.push(id);
  return writes;
}

const STALE_JOB = 'This job changed. Reload and try again.';
const STALE_PAGE = 'This page is out of date. Reload and try again.';
const REPORT_KEYS = ['reportSqlQuery', 'slackNotifyAlways', 'slackNotifyOnThreshold'] as const;
const JOB_KEYS = [
  'name',
  'description',
  'isActive',
  'notifyEmail',
  'slackChannels',
  'slackMentionUserIds',
  'slackThreadingEnabled',
  'slackIncludeData',
  'slackAttachCsv',
  'analysisInstructions',
] as const;

export type PatchPlan =
  | { ok: false; status: 400 | 409; error: string }
  | { ok: true; checkWrites: CheckWrites | null; jobUpdate: Partial<JobRow> };

/** What a parsed PATCH writes to the job and its checks; the job row mirrors the resulting first check. */
export function planPatch(args: { job: JobRow; liveChecks: CheckRow[]; body: PatchBody; now: Date }): PatchPlan {
  try {
    return plan(args);
  } catch (err) {
    if (err instanceof ScheduleError) return { ok: false, status: 400, error: err.message };
    throw err;
  }
}

class ScheduleError extends Error {}

/** computeNextRun, with its failures marked as bad input rather than bugs. */
function nextRun(cron: string, tz: string, now: Date): Date {
  try {
    return computeNextRun(cron, tz, now);
  } catch (err) {
    throw new ScheduleError(err instanceof Error ? err.message : 'Invalid schedule');
  }
}

function plan({ job, liveChecks, body, now }: { job: JobRow; liveChecks: CheckRow[]; body: PatchBody; now: Date }): PatchPlan {
  const live = liveChecks.filter((c) => !c.deletedAt).sort((a, b) => a.position - b.position);
  const reportTouched = REPORT_KEYS.some((k) => k in body);

  if (!live.length && (body.checks || reportTouched)) return { ok: false, status: 409, error: STALE_JOB };
  // An edit form from before checks sends them flat; applying it would overwrite only check #1.
  if (CHECK_FIELDS.some((k) => k in body)) return { ok: false, status: 400, error: STALE_PAGE };

  const effectiveReport = 'reportSqlQuery' in body ? body.reportSqlQuery?.trim() || null : job.reportSqlQuery;

  let checkWrites: CheckWrites | null = null;
  if (body.checks) {
    const err = checkReportRule(body.checks, !!effectiveReport);
    if (err) return { ok: false, status: 400, error: err };
    checkWrites = planCheckWrites(live, body.checks, now);
    if (checkWrites.unknownIds.length) return { ok: false, status: 409, error: STALE_JOB };
  } else if (reportTouched && effectiveReport) {
    const err = checkReportRule(live, true);
    if (err) return { ok: false, status: 400, error: err };
  }

  const resuming = body.isActive === true && !job.isActive;
  if (resuming && live.length) {
    // A paused check's nextRunAt may have passed; keeping it would fire on the next tick.
    checkWrites ??= { inserts: [], updates: [], softDeletes: [], unknownIds: [] };
    const deleted = new Set(checkWrites.softDeletes);
    for (const row of live) {
      if (deleted.has(row.id)) continue;
      const update = checkWrites.updates.find((u) => u.id === row.id);
      if (update?.values.nextRunAt) continue;
      const cron = (update?.values.cronExpression as string | undefined) ?? row.cronExpression;
      const tz = (update?.values.timezone as string | undefined) ?? row.timezone;
      const nextRunAt = nextRun(cron, tz, now);
      if (update) update.values.nextRunAt = nextRunAt;
      else checkWrites.updates.push({ id: row.id, values: { nextRunAt } });
    }
  }

  const jobUpdate: Record<string, unknown> = {};
  for (const k of JOB_KEYS) if (k in body) jobUpdate[k] = body[k];

  if (reportTouched || body.checks) {
    const thresholdEnabled = (body.checks ?? live).some((c) => c.thresholdEnabled);
    const report = normalizeReportConfig(job, { ...body, thresholdEnabled });
    for (const k of REPORT_KEYS) jobUpdate[k] = report[k];
  }

  const first = firstCheck(live, body.checks, checkWrites);
  if (first) Object.assign(jobUpdate, jobMirrorOf(first));
  else if (resuming) jobUpdate.nextRunAt = nextRun(job.cronExpression, job.timezone, now);

  jobUpdate.updatedAt = now;
  return { ok: true, checkWrites, jobUpdate: jobUpdate as Partial<JobRow> };
}

/** The position-0 check after the writes: its row with its planned update, or the insert, which has never run. */
function firstCheck(live: CheckRow[], input: CheckInput[] | undefined, writes: CheckWrites | null): CheckRow | null {
  const id = input ? input[0].id : live[0]?.id;
  if (id === undefined) {
    const insert = writes?.inserts.find((i) => i.position === 0);
    return insert ? ({ ...insert, lastRunAt: null } as unknown as CheckRow) : null;
  }
  const row = live.find((c) => c.id === id);
  if (!row) return null;
  const update = writes?.updates.find((u) => u.id === id);
  return { ...row, ...update?.values };
}
