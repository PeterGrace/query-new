import { afterAll, describe, expect, it, vi } from 'vitest';
import { CHAT_RUN_ANSWER, CHAT_RUN_EVENTS } from './__fixtures__/chat-run';

/**
 * loadChatEvalDraft against a real, migrated Postgres: an answer in chat as
 * the makings of an eval case, read only through the admin's org and a session
 * they may view. Runs only with EVAL_DRAFT_DB_TESTS=1 and DATABASE_URL.
 */
// No org config saved: sessions default to private (and the config cache's LISTEN stays closed).
vi.mock('@/lib/org-config/current', () => ({ getOrgSection: vi.fn(async () => null) }));

describe.runIf(process.env.EVAL_DRAFT_DB_TESTS === '1')('loadChatEvalDraft, against Postgres', async () => {
  const { db } = await import('@/lib/db');
  const { eq, inArray, sql } = await import('drizzle-orm');
  const { messages, organizations, profiles, runEvents, runs, sessions } = await import('@/lib/db/schema');
  const { loadChatEvalDraft } = await import('./chat-draft');

  const tag = crypto.randomUUID().slice(0, 8);
  const created = { orgs: [] as string[], users: [] as string[], sessions: [] as string[] };
  const at = (minute: number) => new Date(Date.UTC(2026, 10, 18, 12, minute));

  async function org() {
    const [o] = await db.insert(organizations).values({ slug: `evdr-${tag}-${created.orgs.length}`, name: 'Eval draft' }).returning({ id: organizations.id });
    created.orgs.push(o.id);
    return o.id;
  }
  async function user() {
    const [u] = await db.insert(profiles).values({ email: `evdr-${tag}-${created.users.length}@example.test` }).returning({ id: profiles.id });
    created.users.push(u.id);
    return u.id;
  }

  /** A chat with two earlier turns, a question, its run (events kept or not) and the answer. */
  async function seedChat(opts: { orgId: string; ownerId: string; viewAccess?: 'private' | 'org'; keepEvents?: boolean; runOrgId?: string }) {
    const [s] = await db
      .insert(sessions)
      .values({ orgId: opts.orgId, userId: opts.ownerId, ...(opts.viewAccess && { viewAccess: opts.viewAccess }) })
      .returning({ id: sessions.id });
    created.sessions.push(s.id);
    const msg = async (role: string, content: string, minute: number) =>
      (await db.insert(messages).values({ sessionId: s.id, role, content, createdAt: at(minute) }).returning({ id: messages.id }))[0].id;
    await msg('user', 'Use finance numbers only.', 0);
    await msg('assistant', 'Noted: finance tables only.', 1);
    const question = await msg('user', '  What is our ARR, and how many customers did we add?  ', 2);
    const [run] = await db
      .insert(runs)
      .values({ orgId: opts.runOrgId ?? opts.orgId, sessionId: s.id, userId: opts.ownerId, messageId: question, status: 'completed', surface: 'chat', createdAt: at(2), startedAt: at(2) })
      .returning({ id: runs.id });
    // Queued while the first ran: created before the answer, started after it.
    const next = await msg('user', 'And churn?', 3);
    await db.insert(runs).values({ orgId: opts.orgId, sessionId: s.id, userId: opts.ownerId, messageId: next, status: 'completed', surface: 'chat', createdAt: at(3), startedAt: at(6) });
    const reply = await msg('assistant', CHAT_RUN_ANSWER, 5);
    if (opts.keepEvents !== false) {
      const events = [...CHAT_RUN_EVENTS, { type: 'done', data: { type: 'done', content: s.id, replyId: reply } }];
      await db.insert(runEvents).values(events.map((e, seq) => ({ runId: run.id, seq, ...e })));
    }
    return { sessionId: s.id, reply, question, runId: run.id };
  }

  afterAll(async () => {
    if (created.sessions.length) {
      await db.delete(runs).where(inArray(runs.sessionId, created.sessions));
      await db.delete(sessions).where(inArray(sessions.id, created.sessions));
    }
    if (created.users.length) await db.delete(profiles).where(inArray(profiles.id, created.users));
    if (created.orgs.length) await db.delete(organizations).where(inArray(organizations.id, created.orgs));
  });

  it('builds the draft from the run that answered: its question, the chat before it, and the figures matched to its results', async () => {
    const orgId = await org();
    const owner = await user();
    const { reply } = await seedChat({ orgId, ownerId: owner });
    const result = await loadChatEvalDraft(orgId, owner, reply);
    expect(result.kind).toBe('ok');
    if (result.kind !== 'ok') return;
    expect(result.draft).toMatchObject({
      messageId: reply,
      question: 'What is our ARR, and how many customers did we add?',
      history: [
        { role: 'user', content: 'Use finance numbers only.' },
        { role: 'assistant', content: 'Noted: finance tables only.' },
      ],
      sqlRan: true,
      resultsKept: true,
    });
    expect(result.draft.kpis.map((k) => [k.column, k.value])).toEqual([
      ['ARR', 24412345.67],
      ['GROWTH', 0.1251],
      ['NEW_CUSTOMERS', 1234],
      ['REVENUE', 2050000],
      ['REVENUE', 1810000],
      ['REVENUE', 1920000],
    ]);
  });

  it('ends the question with the messages the run took in mid-run, and only those', async () => {
    const orgId = await org();
    const owner = await user();
    const { sessionId, reply, runId } = await seedChat({ orgId, ownerId: owner });
    const steer = (content: string, minute: number, status: string, forRun = runId, kind?: string) =>
      db.insert(messages).values({ sessionId, role: 'user', content, createdAt: at(minute), metadata: { steer: { runId: forRun, status, kind } } as never });
    await steer('  Only Europe  ', 3, 'injected');
    await steer('In EUR, please', 4, 'injected');
    // Never reached the agent, or another run's.
    await steer('Ignore that', 4, 'discarded');
    await steer('Pending', 4, 'pending');
    await steer('Elsewhere', 4, 'injected', crypto.randomUUID());
    // A plan edit the run took: an eval run has no plan.
    await steer('The user revised the plan.\nWork from this version:\n…', 4, 'injected', runId, 'plan_revision');
    const result = await loadChatEvalDraft(orgId, owner, reply);
    expect(result).toMatchObject({
      kind: 'ok',
      draft: { question: 'What is our ARR, and how many customers did we add?\n\nOnly Europe\n\nIn EUR, please', steers: 2 },
    });

    // An unsteered run's draft says so.
    const plain = await seedChat({ orgId, ownerId: owner });
    expect(await loadChatEvalDraft(orgId, owner, plain.reply)).toMatchObject({ kind: 'ok', draft: { steers: 0 } });
  });

  it("drafts the history the run started with: steers before the question the agent never got aren't in it", async () => {
    const orgId = await org();
    const owner = await user();
    const { sessionId, reply } = await seedChat({ orgId, ownerId: owner });
    const earlierRun = crypto.randomUUID();
    // Between the earlier answer (minute 1) and the question (minute 2).
    const steer = (content: string, second: number, status: string, kind?: string) =>
      db.insert(messages).values({
        sessionId,
        role: 'user',
        content,
        createdAt: new Date(at(1).getTime() + second * 1000),
        metadata: { steer: { runId: earlierRun, status, kind } } as never,
      });
    await steer('Cancelled steer', 10, 'discarded');
    await steer('Withdrawn plan edit', 20, 'discarded', 'plan_revision');
    await steer('Taken steer', 30, 'injected');
    await steer('Taken plan edit', 40, 'injected', 'plan_revision');
    await steer('Pending steer', 50, 'pending');
    const result = await loadChatEvalDraft(orgId, owner, reply);
    expect(result.kind === 'ok' ? result.draft.history : result.kind).toEqual([
      { role: 'user', content: 'Use finance numbers only.' },
      { role: 'assistant', content: 'Noted: finance tables only.' },
      { role: 'user', content: 'Taken steer' },
      { role: 'user', content: 'Taken plan edit' },
      { role: 'user', content: 'Pending steer' },
    ]);
  });

  it('keeps the history when the question was stamped by the database, to the microsecond', async () => {
    const orgId = await org();
    const owner = await user();
    const [s] = await db.insert(sessions).values({ orgId, userId: owner }).returning({ id: sessions.id });
    created.sessions.push(s.id);
    const earlier = Date.now() - 60_000;
    await db.insert(messages).values({ sessionId: s.id, role: 'user', content: 'Use finance numbers only.', createdAt: new Date(earlier) });
    await db.insert(messages).values({ sessionId: s.id, role: 'assistant', content: 'Noted: finance tables only.', createdAt: new Date(earlier + 1000) });
    // created_at from defaultNow(), as every insert path leaves it; retried in the
    // rare case it lands on a whole millisecond, which a Date would carry intact.
    let question = '';
    for (let subMs = 0; subMs === 0; ) {
      if (question) await db.delete(messages).where(eq(messages.id, question));
      const [q] = await db
        .insert(messages)
        .values({ sessionId: s.id, role: 'user', content: 'What is our ARR?' })
        .returning({ id: messages.id, subMs: sql<number>`extract(microseconds from ${messages.createdAt})::int % 1000` });
      question = q.id;
      subMs = q.subMs;
    }
    const [run] = await db
      .insert(runs)
      .values({ orgId, sessionId: s.id, userId: owner, messageId: question, status: 'completed', surface: 'chat', startedAt: new Date() })
      .returning({ id: runs.id });
    const [reply] = await db.insert(messages).values({ sessionId: s.id, role: 'assistant', content: CHAT_RUN_ANSWER }).returning({ id: messages.id });
    await db.insert(runEvents).values({ runId: run.id, seq: 0, type: 'done', data: { type: 'done', content: s.id, replyId: reply.id } });
    const result = await loadChatEvalDraft(orgId, owner, reply.id);
    expect(result.kind === 'ok' ? result.draft.history : result.kind).toEqual([
      { role: 'user', content: 'Use finance numbers only.' },
      { role: 'assistant', content: 'Noted: finance tables only.' },
    ]);
  });

  it('tells an answer before the question from one after it within the same millisecond', async () => {
    const orgId = await org();
    const owner = await user();
    const ts = (t: string) => sql`${`2026-11-18T12:02:${t}Z`}::timestamptz`;
    async function chat(times: { before?: string; question: string; between?: string; reply: string }) {
      const [s] = await db.insert(sessions).values({ orgId, userId: owner }).returning({ id: sessions.id });
      created.sessions.push(s.id);
      const msg = async (role: string, content: string, t: string) =>
        (await db.insert(messages).values({ sessionId: s.id, role, content, createdAt: ts(t) as never }).returning({ id: messages.id }))[0].id;
      if (times.before) await msg('assistant', 'An earlier answer.', times.before);
      const question = await msg('user', 'What is our ARR?', times.question);
      // Events pruned: the run is found by start time, and the reply checked to be its first answer.
      await db.insert(runs).values({ orgId, sessionId: s.id, userId: owner, messageId: question, status: 'completed', surface: 'chat', startedAt: at(2) });
      if (times.between) await msg('assistant', 'Another answer.', times.between);
      return msg('assistant', CHAT_RUN_ANSWER, times.reply);
    }
    // An answer just before the question is not between it and the reply...
    expect((await loadChatEvalDraft(orgId, owner, await chat({ before: '00.123100', question: '00.123400', reply: '00.500000' }))).kind).toBe('ok');
    // ...and one just before the reply is.
    expect(await loadChatEvalDraft(orgId, owner, await chat({ question: '00.100000', between: '00.500100', reply: '00.500400' }))).toEqual({ kind: 'no-run' });
  });

  it('finds the question by start time once the run events are pruned, and matches no figures', async () => {
    const orgId = await org();
    const owner = await user();
    const { reply } = await seedChat({ orgId, ownerId: owner, keepEvents: false });
    const result = await loadChatEvalDraft(orgId, owner, reply);
    expect(result).toMatchObject({ kind: 'ok', draft: { question: 'What is our ARR, and how many customers did we add?', kpis: [], resultsKept: false, sqlRan: true } });
  });

  it("doesn't hand an answer written without a run the question and results of an earlier run", async () => {
    const orgId = await org();
    const owner = await user();
    const { sessionId } = await seedChat({ orgId, ownerId: owner });
    // Written directly (as the dashboard widget chat does), after the run's own reply.
    const [direct] = await db
      .insert(messages)
      .values({ sessionId, role: 'assistant', content: 'ARR is $24.4M.', createdAt: at(30) })
      .returning({ id: messages.id });
    expect(await loadChatEvalDraft(orgId, owner, direct.id)).toEqual({ kind: 'no-run' });

    // Same once the events are pruned: an answer already lies between the question and it.
    const pruned = await seedChat({ orgId, ownerId: owner, keepEvents: false });
    const [late] = await db
      .insert(messages)
      .values({ sessionId: pruned.sessionId, role: 'assistant', content: 'Another answer.', createdAt: at(5) })
      .returning({ id: messages.id });
    await db.update(messages).set({ createdAt: at(4) }).where(eq(messages.id, pruned.reply));
    expect(await loadChatEvalDraft(orgId, owner, late.id)).toEqual({ kind: 'no-run' });
  });

  it("reads another org's answer as not found, and an answer whose run is another org's as having no run", async () => {
    const orgA = await org();
    const orgB = await org();
    const owner = await user();
    const { reply } = await seedChat({ orgId: orgA, ownerId: owner });
    expect(await loadChatEvalDraft(orgB, owner, reply)).toEqual({ kind: 'not-found' });

    const foreignRun = await seedChat({ orgId: orgA, ownerId: owner, runOrgId: orgB, keepEvents: true });
    // Its own run is orgB's; the only run of orgA that started before the answer is none.
    const result = await loadChatEvalDraft(orgA, owner, foreignRun.reply);
    expect(result.kind === 'ok' ? result.draft.question : result.kind).toBe('no-run');
  });

  it("reads a private session the admin isn't in as not found, and an org-viewable one as theirs to draft from", async () => {
    const orgId = await org();
    const owner = await user();
    const admin = await user();
    const privateChat = await seedChat({ orgId, ownerId: owner, viewAccess: 'private' });
    expect(await loadChatEvalDraft(orgId, admin, privateChat.reply)).toEqual({ kind: 'not-found' });
    const shared = await seedChat({ orgId, ownerId: owner, viewAccess: 'org' });
    expect((await loadChatEvalDraft(orgId, admin, shared.reply)).kind).toBe('ok');
  });

  it('reads a user message, or no message, as not found', async () => {
    const orgId = await org();
    const owner = await user();
    const { question } = await seedChat({ orgId, ownerId: owner });
    expect(await loadChatEvalDraft(orgId, owner, question)).toEqual({ kind: 'not-found' });
    expect(await loadChatEvalDraft(orgId, owner, crypto.randomUUID())).toEqual({ kind: 'not-found' });
  });
});
