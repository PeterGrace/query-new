import { beforeEach, describe, expect, it, vi } from 'vitest';

/** startPaperRun: a paper run no composer sent (a comment's @query, a chat's paper draft). */

const h = vi.hoisted(() => ({
  inserted: [] as { table: unknown; values: Record<string, unknown> }[],
  limits: vi.fn(),
  llm: vi.fn(),
  admit: vi.fn(),
  execute: vi.fn(),
}));

vi.mock('@/lib/db', async () => {
  const schema = await import('@/lib/db/schema');
  return {
    db: {
      insert: (table: unknown) => ({
        values: (values: Record<string, unknown>) => {
          h.inserted.push({ table, values });
          return { returning: async () => [{ id: table === schema.messages ? 'msg-1' : 'run-1' }] };
        },
      }),
      select: () => ({ from: () => ({ innerJoin: () => ({ where: async () => [] }) }) }),
    },
  };
});
vi.mock('@/lib/agent/run-admission', () => ({ admitRun: h.admit, checkOrgRunLimits: h.limits, notifyQueueChanged: vi.fn() }));
vi.mock('@/lib/agent/provider-config', () => ({ llmSetupRefusal: h.llm }));
vi.mock('@/lib/warehouse/adapters/snowflake', () => ({ resolveRunClient: async () => null }));
vi.mock('@/lib/agent/run-manager', () => ({ executeRun: h.execute }));

const { paperRunRefusal, startPaperRun } = await import('./run');
const schema = await import('@/lib/db/schema');

const paper = { id: 'p1', sessionId: 's1', userId: 'u1' } as never;
const base = { paper, user: { id: 'u1', email: 'o@acme.com' }, orgId: 'org', message: 'Draft this paper' };
const message = () => h.inserted.find((i) => i.table === schema.messages)!.values;

beforeEach(() => {
  h.inserted = [];
  vi.clearAllMocks();
  h.limits.mockResolvedValue(null);
  h.llm.mockResolvedValue(null);
  h.admit.mockResolvedValue('running');
  h.execute.mockResolvedValue(undefined);
});

describe('startPaperRun', () => {
  it('runs a thread request with no history and no draft mark, as before', async () => {
    expect(await startPaperRun(base)).toEqual({ runId: 'run-1' });
    expect(message()).not.toHaveProperty('metadata');
    expect(h.execute.mock.calls[0][0]).toMatchObject({ history: [], paperId: 'p1' });
    expect(h.execute.mock.calls[0][0]).not.toHaveProperty('isPaperDraft');
  });

  // Review of #941: the history window dropped a long draft's first turns.
  it("marks a draft on its message, for a queued run, and runs it with the whole history", async () => {
    const history = [{ role: 'user' as const, content: 'Q' }, { role: 'assistant' as const, content: 'A' }];
    await startPaperRun({ ...base, history, draft: true });
    expect(message()).toMatchObject({ sessionId: 's1', role: 'user', content: 'Draft this paper', metadata: { paper_draft: true } });
    expect(h.execute.mock.calls[0][0]).toMatchObject({ history, isPaperDraft: true, paperId: 'p1' });
  });

  it('stores a display text next to the model input, and runs the model input', async () => {
    await startPaperRun({ ...base, message: '<comment_thread>[]</comment_thread>', displayText: 'a@acme.com: @query check it' });
    expect(message()).toMatchObject({ content: '<comment_thread>[]</comment_thread>', metadata: { display_text: 'a@acme.com: @query check it' } });
    expect(message().metadata).not.toHaveProperty('paper_draft');
    expect(h.execute.mock.calls[0][0]).toMatchObject({ message: '<comment_thread>[]</comment_thread>' });
  });

  it('starts nothing for a queued run beyond its row, and keeps the mark there', async () => {
    h.admit.mockResolvedValue('queued');
    await startPaperRun({ ...base, draft: true });
    expect(message()).toMatchObject({ metadata: { paper_draft: true } });
    expect(h.execute).not.toHaveBeenCalled();
  });

  it("refuses, writing nothing, when the org can't run: its limits first, then its LLM setup", async () => {
    h.limits.mockResolvedValueOnce({ message: 'Too many runs.' });
    expect(await startPaperRun(base)).toEqual({ error: 'Too many runs.' });
    h.llm.mockResolvedValueOnce('No LLM.');
    expect(await paperRunRefusal('org')).toBe('No LLM.');
    expect(h.inserted).toEqual([]);
  });
});
