import { afterAll, describe, expect, it } from 'vitest';
import { inArray } from 'drizzle-orm';
import { composeAskUserContent, formatAnswersMessage, type AskUserInput } from '@/lib/ask-user';
import { CreateBodySchema, type FlatCreateBody } from '@/lib/scheduler/scheduled-query-body';
import { ALERT_NO, ALERT_QUESTION_ID, ALERT_YES } from '../alert-offer';

/**
 * dbConfirmationStore's SQL against a real, migrated Postgres: the ask is
 * traced to the run that made it through its ask_user tool_result event, and
 * every read is scoped to the run's session and org. The unit suite has no
 * database, so this runs only with SCHEDULED_QUERY_DB_TESTS=1 and DATABASE_URL.
 */

describe.runIf(process.env.SCHEDULED_QUERY_DB_TESTS === '1')('create_scheduled_query against Postgres', async () => {
  const { db } = await import('@/lib/db');
  const { messages, organizations, profiles, runEvents, runs, scheduledQueries, scheduledQueryChecks, sessions, SINGLE_ORG_ID } = await import('@/lib/db/schema');
  const { CHECK_FIELDS } = await import('@/lib/scheduler/check-config');
  const { executeCreateScheduledQuery, loadAlertConfirmation, proposalLine } = await import('./scheduled-query');
  const { buildZidaneToolMap } = await import('../zidane/tools');
  const { ALL_CONNECTOR_TYPES } = await import('../connectors/registry');

  const INPUT = {
    name: 'smoke',
    sqlQuery: 'SELECT 0.3 AS conversion',
    cronExpression: '0 9 * * *',
    scheduleLabel: 'Daily',
    thresholdMetric: 'first_value',
    thresholdColumn: 'CONVERSION',
    thresholdOperator: 'lt',
    thresholdValue: 0.32,
  };
  const asked: AskUserInput = {
    kind: 'clarify',
    questions: [{
      id: ALERT_QUESTION_ID,
      question: 'Alert you when conversion is below 32%?',
      options: [{ label: ALERT_NO }, { label: ALERT_YES, description: proposalLine(CreateBodySchema.parse({ ...INPUT, thresholdEnabled: true }) as FlatCreateBody) }],
    }],
  };
  const created = { users: [] as string[], sessions: [] as string[], orgs: [] as string[] };

  async function user() {
    const [p] = await db.insert(profiles).values({ email: `sq-${crypto.randomUUID()}@example.test` }).returning({ id: profiles.id });
    created.users.push(p.id);
    return p.id;
  }

  async function session(userId: string) {
    const [s] = await db.insert(sessions).values({ userId, orgId: SINGLE_ORG_ID }).returning({ id: sessions.id });
    created.sessions.push(s.id);
    return s.id;
  }

  /**
   * `asker`'s run asks; `answerer` answers `selected`, which starts their run.
   * `askRun` moves the asking run (and its ask_user event) to another session or org.
   */
  async function conversation(asker: string, answerer: string, selected = ALERT_YES, askRun: { sessionId?: string; orgId?: string } = {}) {
    const sessionId = await session(asker);
    const s = { id: sessionId };
    const t = Date.now() - 60_000;
    const [question] = await db.insert(messages).values({ sessionId: askRun.sessionId ?? s.id, role: 'user', content: 'why did conversion drop?', createdByUserId: asker, createdAt: new Date(t) }).returning({ id: messages.id });
    const [askRunRow] = await db.insert(runs).values({ sessionId: askRun.sessionId ?? s.id, userId: asker, messageId: question.id, orgId: askRun.orgId ?? SINGLE_ORG_ID, surface: 'chat', status: 'completed' }).returning({ id: runs.id });
    const askRunId = askRunRow.id;
    await db.insert(runEvents).values({ runId: askRunId, seq: 1, type: 'tool_result', data: { type: 'tool_result', toolName: 'ask_user', callId: 'toolu_1', toolResult: asked } });
    await db.insert(messages).values({
      sessionId: s.id,
      role: 'assistant',
      content: composeAskUserContent(`It fell.\n\n\`\`\`sql\n${INPUT.sqlQuery}\n\`\`\``, asked),
      metadata: { pending_questions: { id: 'toolu_1', ...asked } },
      createdAt: new Date(t + 1000),
    });
    const [answer] = await db.insert(messages).values({
      sessionId: s.id,
      role: 'user',
      content: formatAnswersMessage(asked, { answers: { [ALERT_QUESTION_ID]: { selected: [selected] } } }),
      createdByUserId: answerer,
      createdAt: new Date(t + 2000),
    }).returning({ id: messages.id });
    const [answerRun] = await db.insert(runs).values({ sessionId: s.id, userId: answerer, messageId: answer.id, orgId: SINGLE_ORG_ID, surface: 'chat' }).returning({ id: runs.id });
    return answerRun.id;
  }

  afterAll(async () => {
    await db.delete(scheduledQueries).where(inArray(scheduledQueries.userId, created.users));
    await db.delete(sessions).where(inArray(sessions.id, created.sessions));
    await db.delete(profiles).where(inArray(profiles.id, created.users));
    if (created.orgs.length) await db.delete(organizations).where(inArray(organizations.id, created.orgs));
  });

  it('refuses an ask whose ask_user event belongs to another session or org', async () => {
    const a = await user();
    const elsewhere = await conversation(a, a, ALERT_YES, { sessionId: await session(a) });
    expect(await loadAlertConfirmation({ runId: elsewhere, orgId: SINGLE_ORG_ID })).toMatchObject({ offeredTo: null });
    expect(await executeCreateScheduledQuery(INPUT, { userId: a, orgId: SINGLE_ORG_ID, runId: elsewhere })).toMatchObject({ type: 'error', error: expect.stringMatching(/offered to another user/) });

    const [org] = await db.insert(organizations).values({ slug: `sq-${crypto.randomUUID()}`, name: 'Other org' }).returning({ id: organizations.id });
    created.orgs.push(org.id);
    const otherOrg = await conversation(a, a, ALERT_YES, { orgId: org.id });
    expect(await loadAlertConfirmation({ runId: otherOrg, orgId: SINGLE_ORG_ID })).toMatchObject({ offeredTo: null });
    expect(await executeCreateScheduledQuery(INPUT, { userId: a, orgId: SINGLE_ORG_ID, runId: otherOrg })).toMatchObject({ type: 'error' });
    expect(await db.select().from(scheduledQueries).where(inArray(scheduledQueries.userId, [a]))).toHaveLength(0);
  });

  it('creates once per confirmation, through the run\'s tool map', async () => {
    const a = await user();
    const runId = await conversation(a, a);
    const map = buildZidaneToolMap([], {
      userId: a,
      runId,
      orgId: SINGLE_ORG_ID,
      connectors: { config: undefined, deploymentEnv: true, secrets: async () => '', enabled: ALL_CONNECTOR_TYPES },
      snowflakeConn: null,
      includeMemoryTool: false,
      includeScheduledQueryTool: true,
      onSideEffect: async () => {},
    });
    const call = (callId: string) => map.create_scheduled_query.execute(INPUT, { callId } as Parameters<typeof map.create_scheduled_query.execute>[1]);
    expect(await call('c1')).toMatch(/"created":true/);
    await expect(call('c2')).rejects.toHaveProperty('message', 'Error: Not created: this confirmation already created an alert.');
    expect(await db.select().from(scheduledQueries).where(inArray(scheduledQueries.userId, [a]))).toHaveLength(1);
  });

  it('creates on the asker\'s yes, in the run org', async () => {
    const a = await user();
    const runId = await conversation(a, a);
    expect(await loadAlertConfirmation({ runId, orgId: SINGLE_ORG_ID })).toMatchObject({ offeredTo: a, answeredBy: a });
    const res = await executeCreateScheduledQuery(INPUT, { userId: a, orgId: SINGLE_ORG_ID, runId });
    expect(res).toMatchObject({ type: 'data', data: { created: true } });

    // One check, 'Check 1', whose columns the job row mirrors.
    const [job] = await db.select().from(scheduledQueries).where(inArray(scheduledQueries.userId, [a]));
    const checks = await db.select().from(scheduledQueryChecks).where(inArray(scheduledQueryChecks.scheduledQueryId, [job.id]));
    expect(checks).toHaveLength(1);
    expect(checks[0]).toMatchObject({ label: 'Check 1', position: 0, deletedAt: null, nextRunAt: job.nextRunAt, lastRunAt: null });
    for (const f of CHECK_FIELDS) expect(checks[0][f], f).toEqual(job[f]);
    expect(job).toMatchObject({ thresholdEnabled: true, thresholdValue: '0.320000', lastRunAt: null });
  });

  it('refuses a collaborator\'s yes, "Not now", and the wrong org', async () => {
    const a = await user();
    const b = await user();
    const collab = await conversation(a, b);
    expect(await executeCreateScheduledQuery(INPUT, { userId: b, orgId: SINGLE_ORG_ID, runId: collab })).toMatchObject({ type: 'error', error: expect.stringMatching(/offered to another user/) });
    const no = await conversation(a, a, ALERT_NO);
    expect(await executeCreateScheduledQuery(INPUT, { userId: a, orgId: SINGLE_ORG_ID, runId: no })).toMatchObject({ type: 'error', error: expect.stringMatching(/do not offer it again/) });
    const yes = await conversation(a, a);
    expect(await loadAlertConfirmation({ runId: yes, orgId: '00000000-0000-0000-0000-0000000000ff' })).toBeNull();
    const rows = await db.select().from(scheduledQueries).where(inArray(scheduledQueries.userId, [a, b]));
    expect(rows).toHaveLength(0);
  });
});
