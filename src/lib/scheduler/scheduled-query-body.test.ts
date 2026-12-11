import { describe, expect, it } from 'vitest';
import {
  CreateBodySchema,
  ChecksSchema,
  MAX_CHECKS_PER_JOB,
  PatchBodySchema,
  canonicalTimeZone,
  checkReportRule,
} from './scheduled-query-body';

describe('canonicalTimeZone', () => {
  it('corrects the case of a zone name', () => {
    expect(canonicalTimeZone('europe/london')).toBe('Europe/London');
  });

  it('trims surrounding whitespace', () => {
    expect(canonicalTimeZone(' Europe/London\t')).toBe('Europe/London');
  });

  it.each(['utc', 'Etc/UTC', 'GMT'])('names %s UTC', (tz) => {
    expect(canonicalTimeZone(tz)).toBe('UTC');
  });

  it('gives every spelling of a zone the same name', () => {
    // Which name Intl picks for Kolkata (Asia/Kolkata or Asia/Calcutta) depends on its ICU data.
    const name = canonicalTimeZone('Asia/Kolkata');

    expect(name).not.toBeNull();
    expect(canonicalTimeZone('asia/kolkata')).toBe(name);
    expect(canonicalTimeZone('ASIA/CALCUTTA')).toBe(name);
  });

  it.each(['Not/AZone', 'Europe/Londres', ''])('refuses the unknown zone %j', (tz) => {
    expect(canonicalTimeZone(tz)).toBeNull();
  });

  it.each(['+05:30', '+0530', '-03', '\u221205:00'])('refuses the UTC offset %j', (tz) => {
    expect(canonicalTimeZone(tz)).toBeNull();
  });
});

const FLAT = {
  name: 'Senders',
  sqlQuery: 'SELECT 1',
  cronExpression: '0 9 * * *',
  scheduleLabel: 'Daily',
  thresholdEnabled: true,
  thresholdMetric: 'row_count',
  thresholdOperator: 'gt',
  thresholdValue: 0,
};

const CHECK = {
  label: 'Paid',
  sqlQuery: 'SELECT 1',
  cronExpression: '0 9 * * *',
  scheduleLabel: 'Daily',
  thresholdMetric: 'row_count',
  thresholdOperator: 'gt',
  thresholdValue: 0,
};

const ID_1 = '11111111-1111-4111-8111-111111111111';

function firstError(schema: { safeParse: (v: unknown) => { success: boolean; error?: { issues: { message: string }[] } } }, v: unknown) {
  const r = schema.safeParse(v);
  return r.success ? null : r.error!.issues[0].message;
}

describe('CreateBodySchema', () => {
  it('create accepts the flat one-check body unchanged', () => {
    const r = CreateBodySchema.parse(FLAT);
    expect(r).toEqual({
      ...FLAT,
      thresholdValue: '0',
      description: null,
      timezone: 'UTC',
      thresholdColumn: null,
      alertMessage: null,
      notifyEmail: false,
      slackChannels: [],
      slackMentionUserIds: [],
      slackThreadingEnabled: true,
      slackIncludeData: true,
      slackAttachCsv: false,
      analysisInstructions: null,
    });
    expect('checks' in r).toBe(false);
  });

  it('keeps the flat error messages and their order', () => {
    const { sqlQuery: _s, ...noSql } = FLAT;
    expect(firstError(CreateBodySchema, noSql)).toBe('SQL query is required');
    expect(firstError(CreateBodySchema, { ...noSql, timezone: 'Not/AZone' })).toBe('SQL query is required');
    expect(firstError(CreateBodySchema, { ...FLAT, isActive: true })).toBe('Field cannot be set: isActive');
    expect(firstError(CreateBodySchema, 'nope')).toBe('Body must be a JSON object');
  });

  it('create accepts checks', () => {
    const r = CreateBodySchema.parse({ name: 'Senders', checks: [CHECK, { ...CHECK, label: 'Free' }] });
    expect(r.checks).toHaveLength(2);
    expect(r.checks![0]).toMatchObject({ label: 'Paid', timezone: 'UTC', thresholdEnabled: false, thresholdColumn: null, alertMessage: null, thresholdValue: '0' });
    expect(r).toMatchObject({ name: 'Senders', description: null, slackChannels: [] });
    expect(r).not.toHaveProperty('sqlQuery');
    expect(r).not.toHaveProperty('timezone');
  });

  it('refuses a top-level check field alongside checks', () => {
    expect(firstError(CreateBodySchema, { name: 'S', sqlQuery: 'SELECT 1', checks: [CHECK] })).toBe('Field cannot be set: sqlQuery');
    expect(firstError(CreateBodySchema, { name: 'S', timezone: 'UTC', checks: [CHECK] })).toBe('Field cannot be set: timezone');
    expect(firstError(CreateBodySchema, { name: 'S', isActive: true, checks: [CHECK] })).toBe('Field cannot be set: isActive');
  });

  it('create refuses check ids', () => {
    expect(firstError(CreateBodySchema, { name: 'S', checks: [{ ...CHECK, id: ID_1 }] })).toMatch(/id/);
  });
});

describe('ChecksSchema', () => {
  it('rejects 0 and 11 checks', () => {
    expect(ChecksSchema.safeParse([]).success).toBe(false);
    const eleven = Array.from({ length: 11 }, (_, i) => ({ ...CHECK, label: `C${i}` }));
    expect(ChecksSchema.safeParse(eleven).success).toBe(false);
    expect(ChecksSchema.safeParse(eleven.slice(0, MAX_CHECKS_PER_JOB)).success).toBe(true);
  });

  it("rejects labels 'A' and 'a'", () => {
    expect(firstError(ChecksSchema, [{ ...CHECK, label: 'A' }, { ...CHECK, label: 'a' }])).toMatch(/a/i);
  });

  it('stores labels trimmed', () => {
    expect(ChecksSchema.parse([{ ...CHECK, label: ' A ' }])[0].label).toBe('A');
  });

  it('rejects repeated ids', () => {
    const err = firstError(ChecksSchema, [{ ...CHECK, id: ID_1, label: 'A' }, { ...CHECK, id: ID_1, label: 'B' }]);
    expect(err).toContain('B');
  });

  it('requires column for sum when threshold enabled', () => {
    const err = firstError(ChecksSchema, [{ ...CHECK, thresholdEnabled: true, thresholdMetric: 'sum' }]);
    expect(err).toContain('Threshold column is required for sum');
    expect(err).toContain('Paid');
    expect(ChecksSchema.safeParse([{ ...CHECK, thresholdEnabled: true, thresholdMetric: 'sum', thresholdColumn: '  ' }]).success).toBe(false);
    expect(ChecksSchema.safeParse([{ ...CHECK, thresholdEnabled: true, thresholdMetric: 'sum', thresholdColumn: 'amt' }]).success).toBe(true);
  });

  it('allows no column for row_count', () => {
    expect(ChecksSchema.safeParse([{ ...CHECK, thresholdEnabled: true }]).success).toBe(true);
  });

  it('reuses FIELDS rules', () => {
    const one = (patch: Record<string, unknown>) => ChecksSchema.safeParse([{ ...CHECK, ...patch }]);
    expect(one({ cronExpression: '0 0 31 2 *' }).success).toBe(false);
    expect(one({ cronExpression: '0 0 29 2 *' }).success).toBe(true);
    expect(one({ timezone: '+05:30' }).success).toBe(false);
    expect(one({ thresholdValue: 1e15 }).success).toBe(false);
    const r = one({ cronExpression: '0  9 * * *' });
    expect(r.success && r.data[0].cronExpression).toBe('0 9 * * *');
  });

  it('drops nothing silently', () => {
    expect(firstError(ChecksSchema, [{ ...CHECK, slackChannels: [] }])).toContain('slackChannels');
  });
});

describe('PatchBodySchema', () => {
  it('patch accepts checks', () => {
    const r = PatchBodySchema.parse({ isActive: false, checks: [{ ...CHECK, id: ID_1 }] });
    expect(r.checks![0]).toMatchObject({ id: ID_1, timezone: 'UTC', thresholdEnabled: false });
  });
});

describe('checkReportRule', () => {
  const checks = [
    { label: 'A', thresholdEnabled: true },
    { label: 'B', thresholdEnabled: false },
    { label: 'C', thresholdEnabled: false },
  ];
  it('null without a report query', () => {
    expect(checkReportRule(checks, false)).toBeNull();
  });
  it('null when every check has a threshold', () => {
    expect(checkReportRule([checks[0]], true)).toBeNull();
  });
  it('names the first threshold-free check', () => {
    expect(checkReportRule(checks, true)).toBe('A job with a report query needs a threshold on every check (check: B)');
  });
});
