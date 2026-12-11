import { z } from 'zod';
import { CHECK_FIELDS, type CheckField } from '@/lib/scheduler/check-config';
import { isValidCron, normalizeCron } from '@/lib/scheduler/cron-utils';
import { THRESHOLD_METRICS, THRESHOLD_OPERATORS, isFiniteThreshold } from '@/lib/scheduler/report-mode';

/**
 * The name Intl resolves a time zone to, so every accepted spelling of a zone
 * (`asia/kolkata`, `Asia/Kolkata`) is stored as one name; null when Intl does
 * not know the zone. UTC offsets (`+05:30`) are refused even where Intl
 * accepts them: not every runtime's Intl does, and a stored zone stays a name.
 */
export function canonicalTimeZone(tz: string): string | null {
  const name = tz.trim();
  if (/^[+\-\u2212]/.test(name)) return null;
  try {
    return new Intl.DateTimeFormat('en-US', { timeZone: name }).resolvedOptions().timeZone;
  } catch (err) {
    if (err instanceof RangeError) return null;
    throw err;
  }
}

const requiredText = (label: string) =>
  z
    .string({ error: (iss) => (iss.input === undefined ? `${label} is required` : `${label} must be text`) })
    .refine((v) => v.trim() !== '', `${label} is required`);
const optionalText = (label: string) => z.string({ error: `${label} must be text or null` }).nullable();
const flag = (label: string) => z.boolean({ error: `${label} must be true or false` });
const idList = (label: string) => z.array(z.string(), { error: `${label} must be a list of IDs` });
const choice = <T extends readonly [string, ...string[]]>(values: T, label: string) =>
  z.enum(values, { error: (iss) => (iss.input === undefined ? `${label} is required` : `Unknown ${label.toLowerCase()}`) });

/**
 * Every column a client may set, with the form it is stored in. POST and PATCH
 * both parse with it; everything else on the row (owner, run bookkeeping,
 * timestamps) is the server's.
 */
const FIELDS = {
  name: requiredText('Name'),
  description: optionalText('Description'),
  sqlQuery: requiredText('SQL query'),
  cronExpression: z
    .string({ error: 'Invalid cron expression' })
    .refine(isValidCron, 'Invalid cron expression')
    .transform(normalizeCron),
  scheduleLabel: requiredText('Schedule label'),
  timezone: requiredText('Time zone').transform((tz, ctx) => {
    const zone = canonicalTimeZone(tz);
    if (zone === null) {
      ctx.addIssue({ code: 'custom', message: `Unknown time zone: ${tz}. Use a zone name such as Europe/London.` });
      return z.NEVER;
    }
    return zone;
  }),
  isActive: flag('isActive'),
  thresholdEnabled: flag('thresholdEnabled'),
  thresholdMetric: choice(THRESHOLD_METRICS, 'Threshold metric'),
  thresholdColumn: optionalText('Threshold column'),
  thresholdOperator: choice(THRESHOLD_OPERATORS, 'Threshold operator'),
  // isFiniteThreshold only lets decimal strings through, so they are stored as sent.
  thresholdValue: z
    .custom<number | string>(isFiniteThreshold, 'Threshold value must be a number')
    .transform((v) => String(v)),
  alertMessage: optionalText('Alert message'),
  notifyEmail: flag('notifyEmail'),
  slackChannels: idList('slackChannels'),
  slackMentionUserIds: idList('slackMentionUserIds'),
  slackNotifyAlways: flag('slackNotifyAlways'),
  slackNotifyOnThreshold: flag('slackNotifyOnThreshold'),
  slackThreadingEnabled: flag('slackThreadingEnabled'),
  slackIncludeData: flag('slackIncludeData'),
  slackAttachCsv: flag('slackAttachCsv'),
  analysisInstructions: optionalText('Analysis instructions'),
  reportSqlQuery: optionalText('Report query'),
};

/** A body naming any key outside `FIELDS` is refused rather than partly applied. */
const strictFields = (refused: string) =>
  z.strictObject(FIELDS, {
    error: (iss) =>
      iss.code === 'unrecognized_keys' ? `${refused}: ${iss.keys.join(', ')}` : 'Body must be a JSON object',
  });

export const MAX_CHECKS_PER_JOB = 10;

/** One check, as the edit form and POST send it; the defaults match the flat POST body's. */
export const CheckSchema = z
  .strictObject(
    {
      id: z.uuid({ error: 'Check id must be a UUID' }).optional(),
      label: requiredText('Label').transform((s) => s.trim()),
      sqlQuery: FIELDS.sqlQuery,
      thresholdEnabled: FIELDS.thresholdEnabled.default(false),
      thresholdMetric: FIELDS.thresholdMetric,
      thresholdColumn: FIELDS.thresholdColumn.default(null),
      thresholdOperator: FIELDS.thresholdOperator,
      thresholdValue: FIELDS.thresholdValue,
      alertMessage: FIELDS.alertMessage.default(null),
      cronExpression: FIELDS.cronExpression,
      scheduleLabel: FIELDS.scheduleLabel,
      timezone: FIELDS.timezone.default('UTC'),
    },
    {
      error: (iss) =>
        iss.code === 'unrecognized_keys' ? `Check field cannot be set: ${iss.keys.join(', ')}` : 'Each check must be a JSON object',
    },
  )
  .superRefine((c, ctx) => {
    // The scheduler reads every metric but row_count from this column, and never alerts without it.
    if (c.thresholdEnabled && c.thresholdMetric !== 'row_count' && !c.thresholdColumn?.trim()) {
      ctx.addIssue({
        code: 'custom',
        path: ['thresholdColumn'],
        message: `Threshold column is required for ${c.thresholdMetric} (check: ${c.label})`,
      });
    }
  });
export type CheckInput = z.output<typeof CheckSchema>;

export const ChecksSchema = z
  .array(CheckSchema, { error: 'checks must be a list' })
  .min(1, 'A job needs at least one check')
  .max(MAX_CHECKS_PER_JOB, `A job has at most ${MAX_CHECKS_PER_JOB} checks`)
  .superRefine((checks, ctx) => {
    const labels = new Set<string>();
    const ids = new Set<string>();
    checks.forEach((c, i) => {
      const label = c.label.trim().toLowerCase();
      if (labels.has(label)) ctx.addIssue({ code: 'custom', path: [i, 'label'], message: `Two checks are labelled ${c.label}` });
      labels.add(label);
      if (c.id === undefined) return;
      if (ids.has(c.id)) ctx.addIssue({ code: 'custom', path: [i, 'id'], message: `Check ${c.label} repeats another check's id` });
      ids.add(c.id);
    });
  });

/** Report and notification settings stay unset when omitted so `normalizeReportConfig` applies its rules over `NEW_ITEM_CONFIG`. */
const CREATE_JOB_DEFAULTS = {
  description: FIELDS.description.default(null),
  notifyEmail: FIELDS.notifyEmail.default(false),
  slackChannels: FIELDS.slackChannels.default([]),
  slackMentionUserIds: FIELDS.slackMentionUserIds.default([]),
  slackNotifyAlways: FIELDS.slackNotifyAlways.optional(),
  slackNotifyOnThreshold: FIELDS.slackNotifyOnThreshold.optional(),
  slackThreadingEnabled: FIELDS.slackThreadingEnabled.default(true),
  slackIncludeData: FIELDS.slackIncludeData.default(true),
  slackAttachCsv: FIELDS.slackAttachCsv.default(false),
  analysisInstructions: FIELDS.analysisInstructions.default(null),
  reportSqlQuery: FIELDS.reportSqlQuery.optional(),
};

/** POST with one check sent flat: the agent tool's body, and the form's before checks. */
const FlatCreateSchema = strictFields('Field cannot be set')
  .omit({ isActive: true })
  .extend({
    ...CREATE_JOB_DEFAULTS,
    timezone: FIELDS.timezone.default('UTC'),
    thresholdEnabled: FIELDS.thresholdEnabled.optional(),
    thresholdColumn: FIELDS.thresholdColumn.default(null),
    alertMessage: FIELDS.alertMessage.default(null),
  });

/** POST with `checks`: the check fields belong inside them, and a new check has no id yet. */
const ChecksCreateSchema = strictFields('Field cannot be set')
  .omit({ isActive: true, ...(Object.fromEntries(CHECK_FIELDS.map((f) => [f, true])) as Record<CheckField, true>) })
  .extend({
    ...CREATE_JOB_DEFAULTS,
    checks: ChecksSchema.superRefine((checks, ctx) => {
      checks.forEach((c, i) => {
        if (c.id !== undefined) ctx.addIssue({ code: 'custom', path: [i, 'id'], message: `A new check has no id (check: ${c.label})` });
      });
    }),
  });

/** A flat POST body: one check, sent as top-level fields. */
export type FlatCreateBody = z.output<typeof FlatCreateSchema> & { checks?: undefined };
/** POST with its check fields inside `checks`; narrow on `checks` to tell the two apart. */
export type CreateBody = FlatCreateBody | z.output<typeof ChecksCreateSchema>;

/**
 * POST: a new item, which starts active. A body without `checks` parses
 * exactly as before (same output, same messages in the same order); with
 * `checks` it parses with the check fields inside them.
 */
export const CreateBodySchema = z.unknown().transform((raw, ctx): CreateBody => {
  const hasChecks = typeof raw === 'object' && raw !== null && 'checks' in raw;
  const parsed = (hasChecks ? ChecksCreateSchema : FlatCreateSchema).safeParse(raw);
  if (parsed.success) return parsed.data as CreateBody;
  for (const issue of parsed.error.issues) ctx.addIssue({ ...issue, code: 'custom', message: issue.message });
  return z.NEVER;
});

/** PATCH: any subset of the fields, as the edit form and the pause toggle send them, or the job's whole check list. */
export const PatchBodySchema = strictFields('Field cannot be edited')
  .partial()
  .extend({ checks: ChecksSchema.optional() });

/** A report query is sent only with a threshold alert, so every check needs a threshold; the error names the first that lacks one. */
export function checkReportRule(
  checks: Pick<CheckInput, 'label' | 'thresholdEnabled'>[],
  hasReportQuery: boolean,
): string | null {
  if (!hasReportQuery) return null;
  const offender = checks.find((c) => !c.thresholdEnabled);
  return offender ? `A job with a report query needs a threshold on every check (check: ${offender.label})` : null;
}
