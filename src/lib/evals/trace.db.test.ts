import { afterAll, describe, expect, it } from 'vitest';

/**
 * reconstructTrace against a real, migrated Postgres: it rebuilds a run's
 * trace from its rows, and reads a run of another org as not found rather than
 * leaking its events. Runs only with EVAL_TRACE_DB_TESTS=1 and DATABASE_URL.
 */
describe.runIf(process.env.EVAL_TRACE_DB_TESTS === '1')('reconstructTrace, against Postgres', async () => {
  const { db } = await import('@/lib/db');
  const { inArray } = await import('drizzle-orm');
  const { claudeCalls, organizations, profiles, runEvents, runs, sessions } = await import('@/lib/db/schema');
  const { reconstructTrace } = await import('./trace');

  const tag = crypto.randomUUID().slice(0, 8);
  const created = { orgs: [] as string[], users: [] as string[], sessions: [] as string[] };

  async function seedRun() {
    const [org] = await db.insert(organizations).values({ slug: `evtr-${tag}-${created.orgs.length}`, name: 'Eval trace' }).returning({ id: organizations.id });
    created.orgs.push(org.id);
    const [user] = await db.insert(profiles).values({ email: `evtr-${tag}-${created.users.length}@example.test` }).returning({ id: profiles.id });
    created.users.push(user.id);
    const [session] = await db.insert(sessions).values({ orgId: org.id, userId: user.id }).returning({ id: sessions.id });
    created.sessions.push(session.id);
    const [run] = await db
      .insert(runs)
      .values({ orgId: org.id, sessionId: session.id, userId: user.id, status: 'completed', surface: 'chat', inputTokens: 11, outputTokens: 22 })
      .returning({ id: runs.id });
    const events = [
      { type: 'tool_use', data: { type: 'tool_use', toolName: 'query_snowflake', toolInput: { sql: 'A' }, callId: 'a' } },
      { type: 'tool_use', data: { type: 'tool_use', toolName: 'query_snowflake', toolInput: { sql: 'B' }, callId: 'b' } },
      { type: 'tool_result', data: { type: 'tool_result', toolName: 'query_snowflake', toolResult: 'rows-B', callId: 'b' } },
      { type: 'tool_result', data: { type: 'tool_result', toolName: 'query_snowflake', toolResult: 'rows-A', callId: 'a' } },
      { type: 'text', data: { type: 'text', content: 'ARR is' } },
      { type: 'text', data: { type: 'text', content: '$24.40M.' } },
    ];
    await db.insert(runEvents).values(events.map((e, seq) => ({ runId: run.id, seq, ...e })));
    await db.insert(claudeCalls).values({ orgId: org.id, userId: user.id, runId: run.id, source: 'main', model: 'claude-opus-5-5', inputTokens: 5, outputTokens: 6 });
    return { orgId: org.id, sessionId: session.id, runId: run.id };
  }

  afterAll(async () => {
    if (created.sessions.length) {
      await db.delete(claudeCalls).where(inArray(claudeCalls.orgId, created.orgs));
      await db.delete(runs).where(inArray(runs.sessionId, created.sessions));
      await db.delete(sessions).where(inArray(sessions.id, created.sessions));
    }
    if (created.users.length) await db.delete(profiles).where(inArray(profiles.id, created.users));
    if (created.orgs.length) await db.delete(organizations).where(inArray(organizations.id, created.orgs));
  });

  it("rebuilds the org's run: paired tool calls, text, tokens and model calls", async () => {
    const { orgId, sessionId, runId } = await seedRun();
    const t = await reconstructTrace(orgId, runId, 1234);
    expect(t).toMatchObject({ runId, sessionId, status: 'completed', finalText: 'ARR is\n\n$24.40M.', tokens: { input: 11, output: 22 }, durationMs: 1234 });
    expect(t.toolCalls.map((c) => [c.input, c.result])).toEqual([[{ sql: 'A' }, 'rows-A'], [{ sql: 'B' }, 'rows-B']]);
    // Stored before the rename as query_snowflake: read back under the current name.
    expect(t.toolCalls.map((c) => c.name)).toEqual(['run_sql', 'run_sql']);
    expect(t.modelCalls).toEqual([{ model: 'claude-opus-5-5', source: 'main', input: 5, output: 6, cacheWrite: 0, cacheRead: 0 }]);
    expect(t.error).toBeUndefined();
  });

  it("reads another org's run as not found, with none of its events or calls", async () => {
    const { runId } = await seedRun();
    const other = await seedRun();
    const t = await reconstructTrace(other.orgId, runId, 0);
    expect(t).toMatchObject({ runId, sessionId: '', status: 'failed', toolCalls: [], finalText: '', modelCalls: [], error: 'run not found' });
  });
});
