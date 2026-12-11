import { describe, expect, it } from 'vitest';
import { CHECK_FIELDS, type CheckRow, type JobRow } from './check-config';
import { planCheckWrites, planPatch, type PatchBody } from './checks-input';
import { computeNextRun } from './cron-utils';
import { PatchBodySchema, type CheckInput } from './scheduled-query-body';

const NOW = new Date('2026-06-01T12:00:00Z');
const PAST = new Date('2026-01-01T00:00:00Z');
const ID_1 = '11111111-1111-4111-8111-111111111111';
const ID_2 = '22222222-2222-4222-8222-222222222222';
const ID_X = '99999999-9999-4999-8999-999999999999';

const job = {
  id: 'job-1',
  orgId: 'org-1',
  userId: 'user-1',
  connectionId: 'conn-1',
  name: 'Senders',
  description: null,
  isActive: true,
  sqlQuery: 'SELECT 1',
  thresholdEnabled: true,
  thresholdMetric: 'row_count',
  thresholdColumn: null,
  thresholdOperator: 'gt',
  thresholdValue: '0',
  alertMessage: null,
  cronExpression: '0 9 * * *',
  scheduleLabel: 'Daily',
  timezone: 'UTC',
  reportSqlQuery: null,
  slackNotifyAlways: true,
  slackNotifyOnThreshold: false,
  nextRunAt: PAST,
  lastRunAt: PAST,
} as unknown as JobRow;

const row = (id: string, position: number, over: Partial<CheckRow> = {}): CheckRow =>
  ({
    id,
    scheduledQueryId: 'job-1',
    label: `Check ${position + 1}`,
    position,
    sqlQuery: `SELECT ${position}`,
    thresholdEnabled: true,
    thresholdMetric: 'row_count',
    thresholdColumn: null,
    thresholdOperator: 'gt',
    thresholdValue: '0',
    alertMessage: null,
    cronExpression: '0 9 * * *',
    scheduleLabel: 'Daily',
    timezone: 'UTC',
    lastRunAt: PAST,
    nextRunAt: PAST,
    deletedAt: null,
    ...over,
  }) as CheckRow;

/** A row as the client sends it back, parsed. */
const inputOf = (r: CheckRow, over: Record<string, unknown> = {}): CheckInput => {
  const raw: Record<string, unknown> = { id: r.id, label: r.label };
  for (const f of CHECK_FIELDS) raw[f] = r[f];
  return PatchBodySchema.parse({ checks: [{ ...raw, ...over }] }).checks![0];
};

const patch = (raw: Record<string, unknown>): PatchBody => PatchBodySchema.parse(raw);

const c1 = row(ID_1, 0);
const c2 = row(ID_2, 1);

describe('planCheckWrites', () => {
  it('keeps nextRunAt when only label changes', () => {
    const w = planCheckWrites([c1], [inputOf(c1, { label: 'Renamed' })], NOW);
    expect(w.updates).toHaveLength(1);
    expect(w.updates[0].values.label).toBe('Renamed');
    expect(w.updates[0].values).not.toHaveProperty('nextRunAt');
    expect(w).toMatchObject({ inserts: [], softDeletes: [], unknownIds: [] });
  });

  it('recomputes on cron change', () => {
    const w = planCheckWrites([c1], [inputOf(c1, { cronExpression: '0 * * * *' })], NOW);
    expect(w.updates[0].values.nextRunAt).toEqual(computeNextRun('0 * * * *', 'UTC', NOW));
  });

  it('recomputes on timezone change', () => {
    const w = planCheckWrites([c1], [inputOf(c1, { timezone: 'Europe/London' })], NOW);
    expect(w.updates[0].values.nextRunAt).toEqual(computeNextRun('0 9 * * *', 'Europe/London', NOW));
  });

  it('insert gets nextRunAt and position', () => {
    const { id: _id, ...fresh } = inputOf(c2, { label: 'New' });
    const w = planCheckWrites([c1], [inputOf(c1), fresh], NOW);
    expect(w.inserts).toHaveLength(1);
    expect(w.inserts[0]).toMatchObject({ label: 'New', position: 1, nextRunAt: computeNextRun('0 9 * * *', 'UTC', NOW) });
    expect(w.inserts[0]).not.toHaveProperty('id');
  });

  it('soft-deletes missing check', () => {
    const w = planCheckWrites([c1, c2], [inputOf(c2)], NOW);
    expect(w.softDeletes).toEqual([ID_1]);
    expect(w.updates).toEqual([expect.objectContaining({ id: ID_2, values: expect.objectContaining({ position: 0 }) })]);
  });

  it('reports foreign id', () => {
    const w = planCheckWrites([c1], [inputOf(c1), inputOf(row(ID_X, 1), { label: 'Foreign' })], NOW);
    expect(w.unknownIds).toEqual([ID_X]);
    expect(w.inserts).toEqual([]);
  });
});

describe('planPatch', () => {
  it('lets an error that is not a schedule failure propagate', () => {
    const broken = [null] as unknown as CheckRow[];
    expect(() => planPatch({ job, liveChecks: broken, body: patch({ sqlQuery: 'SELECT 9' }), now: NOW })).toThrow(TypeError);
  });

  it('stale tab', () => {
    expect(planPatch({ job, liveChecks: [c1], body: patch({ sqlQuery: 'SELECT 9' }), now: NOW })).toEqual({
      ok: false,
      status: 400,
      error: 'This page is out of date. Reload and try again.',
    });
  });

  it('unknown id', () => {
    const r = planPatch({ job, liveChecks: [c1], body: patch({ checks: [inputOf(row(ID_X, 0))] }), now: NOW });
    expect(r).toEqual({ ok: false, status: 409, error: 'This job changed. Reload and try again.' });
  });

  it('no live checks with checks in the body', () => {
    const { id: _id, ...fresh } = inputOf(c1);
    expect(planPatch({ job, liveChecks: [], body: patch({ checks: [fresh] }), now: NOW })).toMatchObject({ ok: false, status: 409 });
    expect(planPatch({ job, liveChecks: [], body: patch({ slackNotifyAlways: false }), now: NOW })).toMatchObject({ ok: false, status: 409 });
  });

  it('report-only PATCH with a threshold-free sibling', () => {
    const free = row(ID_2, 1, { label: 'Free', thresholdEnabled: false });
    const r = planPatch({ job, liveChecks: [c1, free], body: patch({ reportSqlQuery: 'SELECT r' }), now: NOW });
    expect(r).toEqual({ ok: false, status: 400, error: 'A job with a report query needs a threshold on every check (check: Free)' });
  });

  it('report set while every check is threshold-free', () => {
    const r = planPatch({
      job,
      liveChecks: [c1],
      body: patch({ reportSqlQuery: 'SELECT r', checks: [inputOf(c1, { thresholdEnabled: false })] }),
      now: NOW,
    });
    expect(r).toMatchObject({ ok: false, status: 400, error: expect.stringContaining('(check: Check 1)') });
  });

  it('pause and rename a legacy report job whose check has no threshold', () => {
    const legacy = { ...job, reportSqlQuery: 'SELECT r', thresholdEnabled: false } as JobRow;
    const free = row(ID_1, 0, { thresholdEnabled: false });
    expect(planPatch({ job: legacy, liveChecks: [free], body: patch({ isActive: false }), now: NOW })).toMatchObject({ ok: true });
    expect(planPatch({ job: legacy, liveChecks: [free], body: patch({ name: 'Renamed' }), now: NOW })).toMatchObject({ ok: true });
    // Touching the report still enforces the rule.
    expect(planPatch({ job: legacy, liveChecks: [free], body: patch({ slackNotifyAlways: false }), now: NOW })).toMatchObject({ ok: false, status: 400 });
  });

  it('isActive false only', () => {
    const r = planPatch({ job, liveChecks: [c2, c1], body: patch({ isActive: false }), now: NOW });
    if (!r.ok) throw new Error(r.error);
    expect(r.checkWrites).toBeNull();
    expect(r.jobUpdate).toMatchObject({ isActive: false, sqlQuery: 'SELECT 0', nextRunAt: PAST, lastRunAt: PAST, updatedAt: NOW });
  });

  it('resume recomputes every check', () => {
    const paused = { ...job, isActive: false } as JobRow;
    const hourly = row(ID_2, 1, { cronExpression: '0 * * * *' });
    const r = planPatch({ job: paused, liveChecks: [c1, hourly], body: patch({ isActive: true }), now: NOW });
    if (!r.ok) throw new Error(r.error);
    expect(r.checkWrites!.updates).toEqual([
      { id: ID_1, values: { nextRunAt: computeNextRun('0 9 * * *', 'UTC', NOW) } },
      { id: ID_2, values: { nextRunAt: computeNextRun('0 * * * *', 'UTC', NOW) } },
    ]);
    expect(r.jobUpdate.nextRunAt).toEqual(computeNextRun('0 9 * * *', 'UTC', NOW));
    expect(r.jobUpdate.isActive).toBe(true);
  });

  it('resume with a cron change on check #1 recomputes it once', () => {
    const paused = { ...job, isActive: false } as JobRow;
    const r = planPatch({
      job: paused,
      liveChecks: [c1, c2],
      body: patch({ isActive: true, checks: [inputOf(c1, { cronExpression: '30 8 * * *' }), inputOf(c2)] }),
      now: NOW,
    });
    if (!r.ok) throw new Error(r.error);
    const updates = r.checkWrites!.updates;
    expect(updates.map((u) => u.id)).toEqual([ID_1, ID_2]);
    expect(updates[0].values.nextRunAt).toEqual(computeNextRun('30 8 * * *', 'UTC', NOW));
    expect(updates[1].values.nextRunAt).toEqual(computeNextRun('0 9 * * *', 'UTC', NOW));
    expect(r.jobUpdate).toMatchObject({ cronExpression: '30 8 * * *', nextRunAt: computeNextRun('30 8 * * *', 'UTC', NOW) });
  });

  it('isActive only with no live checks', () => {
    const r = planPatch({ job, liveChecks: [], body: patch({ isActive: false }), now: NOW });
    if (!r.ok) throw new Error(r.error);
    expect(r.checkWrites).toBeNull();
    expect(r.jobUpdate).toEqual({ isActive: false, updatedAt: NOW });
  });

  it('resume with no live checks recomputes the job like today', () => {
    const paused = { ...job, isActive: false } as JobRow;
    const r = planPatch({ job: paused, liveChecks: [], body: patch({ isActive: true }), now: NOW });
    if (!r.ok) throw new Error(r.error);
    expect(r.jobUpdate).toEqual({ isActive: true, nextRunAt: computeNextRun('0 9 * * *', 'UTC', NOW), updatedAt: NOW });
  });

  it('allowlist', () => {
    const body = { ...patch({ description: 'd', slackChannels: ['C9'] }), connectionId: 'other', futureColumn: 1 } as PatchBody;
    const r = planPatch({ job, liveChecks: [c1], body, now: NOW });
    if (!r.ok) throw new Error(r.error);
    expect(r.jobUpdate).toMatchObject({ description: 'd', slackChannels: ['C9'] });
    expect(r.jobUpdate).not.toHaveProperty('connectionId');
    expect(r.jobUpdate).not.toHaveProperty('futureColumn');
  });

  it('jobUpdate takes CHECK_FIELDS and nextRunAt only from the mirror', () => {
    const body = { ...patch({ checks: [inputOf(c1, { sqlQuery: 'SELECT new' })] }), nextRunAt: PAST, timezone: 'Asia/Tokyo' } as PatchBody;
    // Top-level check fields are refused outright; with them stripped the mirror alone supplies them.
    expect(planPatch({ job, liveChecks: [c1], body, now: NOW })).toMatchObject({ ok: false, status: 400 });
    const clean = { ...patch({ checks: [inputOf(c1, { sqlQuery: 'SELECT new' })] }), nextRunAt: new Date(0) } as PatchBody;
    const r = planPatch({ job, liveChecks: [c1], body: clean, now: NOW });
    if (!r.ok) throw new Error(r.error);
    expect(r.jobUpdate).toMatchObject({ sqlQuery: 'SELECT new', timezone: 'UTC', nextRunAt: PAST });
  });

  it('removing check #1 mirrors the promoted check', () => {
    const r = planPatch({ job, liveChecks: [c1, c2], body: patch({ checks: [inputOf(c2)] }), now: NOW });
    if (!r.ok) throw new Error(r.error);
    expect(r.checkWrites!.softDeletes).toEqual([ID_1]);
    expect(r.jobUpdate).toMatchObject({ sqlQuery: 'SELECT 1', nextRunAt: PAST, lastRunAt: PAST });
  });

  it('cron change on check #1 mirrors the new nextRunAt', () => {
    const r = planPatch({ job, liveChecks: [c1], body: patch({ checks: [inputOf(c1, { cronExpression: '0 * * * *' })] }), now: NOW });
    if (!r.ok) throw new Error(r.error);
    expect(r.jobUpdate).toMatchObject({ cronExpression: '0 * * * *', nextRunAt: computeNextRun('0 * * * *', 'UTC', NOW) });
  });

  it('new check inserted at position 0 mirrors lastRunAt null', () => {
    const { id: _id, ...fresh } = inputOf(c1, { label: 'Fresh', sqlQuery: 'SELECT fresh' });
    const r = planPatch({ job, liveChecks: [c1], body: patch({ checks: [fresh, inputOf(c1)] }), now: NOW });
    if (!r.ok) throw new Error(r.error);
    expect(r.jobUpdate).toMatchObject({ sqlQuery: 'SELECT fresh', lastRunAt: null, nextRunAt: computeNextRun('0 9 * * *', 'UTC', NOW) });
  });

  it('report keys normalize with the resulting checks', () => {
    const r = planPatch({ job, liveChecks: [c1], body: patch({ reportSqlQuery: '  SELECT r ' }), now: NOW });
    if (!r.ok) throw new Error(r.error);
    expect(r.jobUpdate).toMatchObject({ reportSqlQuery: 'SELECT r', slackNotifyAlways: false, slackNotifyOnThreshold: true, thresholdEnabled: true });
  });
});
