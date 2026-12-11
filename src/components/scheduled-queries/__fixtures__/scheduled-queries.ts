import { vi } from 'vitest';

type Check = ReturnType<typeof check>;

/** A live check as GET /api/scheduled-queries lists it under its job. */
export function check(id: string, label: string, overrides: { nextRunAt?: string | null; lastRunAt?: string | null; scheduleLabel?: string } = {}) {
  return {
    id, label, sqlQuery: 'select 1', cronExpression: '0 9 * * *', scheduleLabel: 'Daily at 9:00', timezone: 'UTC',
    thresholdEnabled: false, thresholdMetric: 'row_count', thresholdColumn: null as string | null, thresholdOperator: 'gt',
    thresholdValue: '0', alertMessage: null as string | null, lastRunAt: null as string | null, nextRunAt: null as string | null, ...overrides,
  };
}

/** A scheduled query as GET /api/scheduled-queries returns it, with one check unless `checks` is given. */
export function scheduledQuery(id: string, name: string, overrides: { isActive?: boolean; checks?: Check[]; connectionId?: string | null } = {}) {
  return {
    id, name, description: null, sqlQuery: 'select 1', cronExpression: '0 9 * * *', scheduleLabel: 'Daily at 9:00',
    timezone: 'UTC', isActive: true, thresholdEnabled: false, thresholdMetric: 'row_count', thresholdColumn: null,
    thresholdOperator: 'gt', thresholdValue: '0', alertMessage: null, notifyEmail: false, slackChannels: [],
    slackMentionUserIds: [], slackNotifyAlways: false, slackNotifyOnThreshold: false, slackThreadingEnabled: false,
    slackIncludeData: false, slackAttachCsv: false, analysisInstructions: null, reportSqlQuery: null,
    lastRunAt: null, nextRunAt: null, createdAt: null, checks: [check(`${id}-c1`, 'Check 1')], ...overrides,
  };
}

/** A completed run as GET /api/scheduled-queries/[id]/runs returns it; rowCount shows as "<rowCount> rows". */
export function scheduledQueryRun(id: string, rowCount: number) {
  return {
    id, status: 'completed', resultRowCount: rowCount, resultSnapshot: null, resultColumns: null, reportSql: null as string | null,
    checkResultRowCount: null, thresholdMetric: null as string | null, thresholdTriggered: null as boolean | null,
    thresholdActualValue: null as string | null, error: null, durationMs: null, startedAt: null, completedAt: null, createdAt: null,
    checkLabel: null, resultTruncated: false, checkResultTruncated: false,
  };
}

/**
 * Stubs fetch: the list returns "Daily signups" (q1) and "Weekly churn" (q2),
 * GET /api/connections `connections`, any other URL an empty run history.
 * Undo with vi.unstubAllGlobals().
 */
export function stubScheduledQueriesFetch(
  queries = [scheduledQuery('q1', 'Daily signups'), scheduledQuery('q2', 'Weekly churn')],
  connections: { id: string; label: string; type: string; engine: string }[] = [],
) {
  vi.stubGlobal('fetch', vi.fn(async (url: string) =>
    new Response(JSON.stringify(
      url === '/api/scheduled-queries' ? { scheduledQueries: queries } : url === '/api/connections' ? { connections } : { runs: [] },
    )),
  ));
}
