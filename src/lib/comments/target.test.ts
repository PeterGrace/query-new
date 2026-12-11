import { describe, expect, it, vi } from 'vitest';

/** Every lookup finds nothing: the session is a plain chat. */
vi.mock('@/lib/db', () => ({
  db: {
    select: () => ({
      from: () => ({
        where: () => Object.assign(Promise.resolve([]), { limit: async () => [] }),
      }),
    }),
  },
}));

const { commentPath } = await import('./target');
const { parseLinkedComment } = await import('./deep-link');
const ORG = '00000000-0000-0000-0000-000000000001';

describe('commentPath', () => {
  it("opens a paper comment's thread", async () => {
    const path = await commentPath({ id: 'c2', artifactId: null, messageId: null, paperId: 'p1', parentId: 'c1' }, 's1', ORG);
    expect(path).toBe('/paper/p1?thread=c1&comment=c2');
    expect(parseLinkedComment(path.slice(path.indexOf('?')))).toMatchObject({ threadId: 'c1', commentId: 'c2' });
  });

  it('opens a new paper thread on itself', async () => {
    expect(await commentPath({ id: 'c1', artifactId: null, messageId: null, paperId: 'p1', parentId: null }, 's1', ORG)).toBe('/paper/p1?thread=c1&comment=c1');
  });

  it("jumps to a message's comments in its chat", async () => {
    const path = await commentPath({ id: 'c1', artifactId: null, messageId: 'm1' }, 's1', ORG);
    expect(path).toBe('/chat/s1?comment=c1&message=m1#message-m1');
    expect(parseLinkedComment(new URL(path, 'https://x').search)).toEqual({ commentId: 'c1', threadId: null, messageId: 'm1', artifactId: null });
  });

  it("opens an artifact's comments in its chat", async () => {
    const path = await commentPath({ id: 'c1', artifactId: 'a1', messageId: null }, 's1', ORG);
    expect(path).toBe('/chat/s1?comment=c1&artifact=a1');
    expect(parseLinkedComment(new URL(path, 'https://x').search)).toMatchObject({ commentId: 'c1', artifactId: 'a1' });
  });
});
