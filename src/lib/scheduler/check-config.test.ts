import { describe, it, expect } from 'vitest';
import { getTableColumns } from 'drizzle-orm';
import { scheduledQueries, scheduledQueryChecks } from '@/lib/db/schema';
import {
  CHECK_FIELDS,
  MIRROR_FIELDS,
  jobMirrorOf,
  mirrorDiff,
  resolveCheckConfig,
  type CheckRow,
  type JobRow,
} from './check-config';

const D = new Date('2026-01-01T00:00:00Z');

const job = {
  id: 'job-1',
  orgId: 'org-1',
  userId: 'user-1',
  connectionId: 'conn-1',
  name: 'Senders',
  sqlQuery: 'SELECT 1',
  thresholdEnabled: true,
  thresholdMetric: 'row_count',
  thresholdColumn: null,
  thresholdOperator: 'gt',
  thresholdValue: '0',
  alertMessage: 'old',
  cronExpression: '0 9 * * *',
  scheduleLabel: 'Daily',
  timezone: 'UTC',
  slackChannels: ['C1'],
  reportSqlQuery: 'SELECT r',
  analysisInstructions: 'look closely',
  nextRunAt: D,
  lastRunAt: D,
} as unknown as JobRow;

const check = {
  id: 'check-1',
  scheduledQueryId: 'job-1',
  label: 'Paid senders',
  position: 0,
  sqlQuery: 'SELECT 2',
  thresholdEnabled: true,
  thresholdMetric: 'row_count',
  thresholdColumn: null,
  thresholdOperator: 'gt',
  thresholdValue: '5',
  alertMessage: null,
  cronExpression: '0 * * * *',
  scheduleLabel: 'Hourly',
  timezone: 'UTC',
  lastRunAt: D,
  nextRunAt: D,
  deletedAt: null,
} as unknown as CheckRow;

describe('resolveCheckConfig', () => {
  it('overlays check fields', () => {
    const r = resolveCheckConfig(job, check, 1);
    expect(r.sqlQuery).toBe('SELECT 2');
    expect(r.thresholdValue).toBe('5');
    expect(r.cronExpression).toBe('0 * * * *');
    expect(r.slackChannels).toEqual(['C1']);
    expect(r.reportSqlQuery).toBe('SELECT r');
    expect(r.analysisInstructions).toBe('look closely');
    expect(r.connectionId).toBe('conn-1');
    expect(r.orgId).toBe('org-1');
    expect(r.id).toBe('job-1');
    expect(r.checkId).toBe('check-1');
    expect(r.checkLabel).toBe('Paid senders');
  });
  it('single check keeps job name', () => {
    expect(resolveCheckConfig(job, check, 1).name).toBe('Senders');
  });
  it('multi check suffixes label', () => {
    expect(resolveCheckConfig(job, check, 2).name).toBe('Senders · Paid senders');
  });
  it('soft-deleted check still resolves', () => {
    const r = resolveCheckConfig(job, { ...check, deletedAt: D }, 1);
    expect(r.sqlQuery).toBe('SELECT 2');
  });
  it('null check returns job', () => {
    const r = resolveCheckConfig(job, null, 0);
    expect(r).toEqual({ ...job, checkId: null, checkLabel: null });
  });
  it('check owns alert text', () => {
    expect(resolveCheckConfig(job, check, 1).alertMessage).toBeNull();
  });
});

describe('jobMirrorOf', () => {
  it('keys equal MIRROR_FIELDS', () => {
    expect(Object.keys(jobMirrorOf({ ...check, lastRunAt: D })).sort()).toEqual([...MIRROR_FIELDS].sort());
  });
});

describe('mirrorDiff', () => {
  const synced = { ...job, ...jobMirrorOf({ ...check, lastRunAt: D }) } as JobRow;
  it('identical returns null', () => {
    expect(mirrorDiff(synced, check)).toBeNull();
  });
  it('job sqlQuery changed', () => {
    expect(mirrorDiff({ ...synced, sqlQuery: 'SELECT 3' }, check)).toEqual({ sqlQuery: 'SELECT 3' });
  });
  it('equal dates as different Date objects', () => {
    expect(mirrorDiff({ ...synced, nextRunAt: new Date(D.getTime()) }, check)).toBeNull();
  });
  it('job nextRunAt later', () => {
    const later = new Date(D.getTime() + 60_000);
    expect(mirrorDiff({ ...synced, nextRunAt: later }, check)).toEqual({ nextRunAt: later });
  });
  it('null vs value differs', () => {
    expect(mirrorDiff({ ...synced, alertMessage: 'x' }, check)).toEqual({ alertMessage: 'x' });
  });
});

describe('CHECK_FIELDS', () => {
  it('matches the schema', () => {
    const skip = ['id', 'scheduledQueryId', 'orgId', 'label', 'position', 'lastRunAt', 'nextRunAt', 'deletedAt', 'createdAt', 'updatedAt'];
    const cols = Object.keys(getTableColumns(scheduledQueryChecks)).filter((k) => !skip.includes(k));
    expect(cols.sort()).toEqual([...CHECK_FIELDS].sort());
    const jobCols = Object.keys(getTableColumns(scheduledQueries));
    for (const f of CHECK_FIELDS) expect(jobCols).toContain(f);
  });
});
