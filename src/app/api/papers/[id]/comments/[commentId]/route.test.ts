import { beforeEach, describe, expect, it, vi } from 'vitest';
import { NextRequest } from 'next/server';
import type * as Y from 'yjs';
import { docFromUpdate, docToJSON, jsonToUpdate } from '@/lib/paper/ydoc';
import type { PMNode } from '@/lib/paper/types';

/**
 * DELETE /api/papers/[id]/comments/[commentId]: the db side is mocked;
 * mutatePaper's callback runs on a real document, to see the marks left.
 */

const PAPER_ID = '11111111-1111-4111-8111-111111111111';
const ORG_ID = '22222222-2222-4222-8222-222222222222';
const USER = { id: '33333333-3333-4333-8333-333333333333', email: 'viewer@example.com' };
const THREAD_ID = '44444444-4444-4444-8444-444444444444';
const OTHER_ID = '55555555-5555-4555-8555-555555555555';
const REPLY_ID = '66666666-6666-4666-8666-666666666666';

const getPaperComment = vi.fn();
const deletePaperComment = vi.fn(async () => {});
vi.mock('@/lib/db/helpers', () => ({ getAuthenticatedUser: vi.fn(async () => USER) }));
vi.mock('@/lib/orgs/context', () => ({ resolveOrgId: vi.fn(async () => ORG_ID) }));
vi.mock('@/lib/paper/access', () => ({ loadOwnOrgPaper: vi.fn(async () => ({ paper: { id: PAPER_ID, orgId: ORG_ID }, access: { canComment: true, canEdit: false } })) }));
vi.mock('@/lib/paper/comments', () => ({
  MAX_COMMENT_CHARS: 10_000,
  getPaperComment: (...args: unknown[]) => getPaperComment(...args),
  deletePaperComment: (...args: unknown[]) => deletePaperComment(...(args as [])),
  updatePaperComment: vi.fn(),
}));
vi.mock('@/lib/request-url', () => ({ getTrustedRequestAppUrlFrom: () => 'https://q.example' }));
const mutatePaper = vi.fn();
vi.mock('@/lib/paper/edit', () => ({ mutatePaper: (...args: unknown[]) => mutatePaper(...args) }));

const { DELETE } = await import('./route');

const comment = (threadId: string) => ({ type: 'comment', attrs: { threadId } });
// Two threads, one inside the other's text: stored under separate keys.
const json: PMNode = {
  type: 'doc',
  content: [
    { type: 'paragraph', attrs: { id: 'p1' }, content: [
      { type: 'text', text: 'Churn ', marks: [comment(THREAD_ID)] },
      { type: 'text', text: 'fell', marks: [comment(THREAD_ID), comment(OTHER_ID)] },
      { type: 'text', text: '. Churn rose.' },
    ] },
    { type: 'bulletList', attrs: { id: 'l1' }, content: [{ type: 'listItem', content: [{ type: 'paragraph', content: [{ type: 'text', text: 'Churn', marks: [{ type: 'bold' }, comment(THREAD_ID)] }] }] }] },
  ],
};

async function del(commentId: string) {
  // load()'s union leaves DELETE's return type possibly undefined; it always responds.
  return (await DELETE(new NextRequest(`https://q.example/api/papers/${PAPER_ID}/comments/${commentId}`, { method: 'DELETE' }), { params: Promise.resolve({ id: PAPER_ID, commentId }) }))!;
}

/** Text runs and the threads marked on them. */
function threads(doc: Y.Doc): Array<[string, string[]]> {
  const out: Array<[string, string[]]> = [];
  const walk = (node: PMNode) => {
    if (node.type === 'text') out.push([node.text ?? '', (node.marks ?? []).filter((m) => m.type === 'comment').map((m) => String(m.attrs?.threadId))]);
    node.content?.forEach(walk);
  };
  walk(docToJSON(doc));
  return out;
}

let doc: Y.Doc;
beforeEach(() => {
  doc = docFromUpdate(jsonToUpdate(json));
  getPaperComment.mockReset();
  deletePaperComment.mockClear();
  mutatePaper.mockReset();
  mutatePaper.mockImplementation(async (_input: unknown, mutate: (d: Y.Doc) => unknown) => ({ result: mutate(doc), seq: 7 }));
});

describe('DELETE /api/papers/[id]/comments/[commentId]', () => {
  it("takes a deleted thread's mark off its text, leaving other threads' and other formatting", async () => {
    getPaperComment.mockResolvedValue({ id: THREAD_ID, parentId: null, userId: USER.id, authorKind: 'user' });
    const res = await del(THREAD_ID);
    expect(res.status).toBe(200);
    expect(deletePaperComment).toHaveBeenCalledWith(PAPER_ID, THREAD_ID);
    expect(mutatePaper).toHaveBeenCalledWith(expect.objectContaining({ paperId: PAPER_ID, orgId: ORG_ID, userId: USER.id, clientId: `comment:${THREAD_ID}` }), expect.any(Function));
    expect(threads(doc)).toEqual([
      ['Churn ', []],
      ['fell', [OTHER_ID]],
      ['. Churn rose.', []],
      ['Churn', []],
    ]);
    expect(docToJSON(doc).content?.[1].content?.[0].content?.[0].content?.[0].marks).toEqual([{ type: 'bold' }]);
  });

  it("leaves the document alone when a reply is deleted", async () => {
    getPaperComment.mockResolvedValue({ id: REPLY_ID, parentId: THREAD_ID, userId: USER.id, authorKind: 'user' });
    expect((await del(REPLY_ID)).status).toBe(200);
    expect(mutatePaper).not.toHaveBeenCalled();
  });

  it('still deletes the thread when its mark cannot be taken off', async () => {
    const errors = vi.spyOn(console, 'error').mockImplementation(() => {});
    getPaperComment.mockResolvedValue({ id: THREAD_ID, parentId: null, userId: USER.id, authorKind: 'user' });
    mutatePaper.mockRejectedValue(new Error('connection reset'));
    expect((await del(THREAD_ID)).status).toBe(200);
    expect(deletePaperComment).toHaveBeenCalled();
    errors.mockRestore();
  });
});
