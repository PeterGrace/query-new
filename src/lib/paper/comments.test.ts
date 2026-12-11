import { beforeEach, describe, expect, it, vi } from 'vitest';

/** Ids that aren't UUIDs stop before the db, where the uuid cast would fail as a 500 (mocked: any call fails the test). */

const select = vi.fn();
const transaction = vi.fn();
vi.mock('@/lib/db', () => ({ db: { select: (...a: unknown[]) => select(...a), transaction: (...a: unknown[]) => transaction(...a) } }));
vi.mock('@/lib/comments/notify-mentions', () => ({ notifyCommentMentions: vi.fn() }));
vi.mock('./sync', () => ({ notifyPaper: vi.fn() }));

const { createPaperComment, deletePaperComment, getPaperComment } = await import('./comments');

const PAPER_ID = '11111111-1111-4111-8111-111111111111';
const NOT_UUIDS = ['a'.repeat(36), '-'.repeat(36), '1111111111111111111111111111111111-1', 'thread-1'];

beforeEach(() => {
  select.mockReset();
  transaction.mockReset();
});

describe('deletePaperComment', () => {
  it("locks the thread as a reply does, then deletes its replies and it in that one transaction", async () => {
    const calls: string[] = [];
    const tx = {
      select: () => ({ from: () => ({ where: () => ({ for: async (mode: string) => void calls.push(`select for ${mode}`) }) }) }),
      delete: () => ({ where: async () => void calls.push('delete') }),
    };
    transaction.mockImplementation(async (fn: (t: typeof tx) => unknown) => fn(tx));
    await deletePaperComment(PAPER_ID, '22222222-2222-4222-8222-222222222222');
    expect(transaction).toHaveBeenCalledTimes(1);
    expect(calls).toEqual(['select for update', 'delete', 'delete']);
  });
});

describe('paper comment ids', () => {
  it.each(NOT_UUIDS)('getPaperComment: %s is no comment', async (id) => {
    expect(await getPaperComment(PAPER_ID, id)).toBeNull();
    expect(select).not.toHaveBeenCalled();
  });

  it.each(NOT_UUIDS)('createPaperComment: a reply to %s is to no thread, for every caller', async (parentId) => {
    const result = await createPaperComment({ paperId: PAPER_ID, orgId: 'org', author: { id: 'u', email: 'u@x.com' }, content: 'Agreed', parentId, authorKind: 'agent' });
    expect(result).toEqual({ ok: false, status: 404, error: 'Thread not found' });
    expect(transaction).not.toHaveBeenCalled();
  });
});
