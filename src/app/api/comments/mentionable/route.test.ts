import { beforeEach, describe, expect, it, vi } from 'vitest';
import { NextRequest } from 'next/server';

let user: { id: string; email: string } | null = { id: 'me', email: 'me@acme.com' };
vi.mock('@/lib/db/helpers', () => ({ getAuthenticatedUser: async () => user }));
vi.mock('@/lib/orgs/context', () => ({ resolveOrgId: async () => 'org' }));
const mentionSuggestions = vi.fn(async () => [{ email: 'jane@acme.com', name: 'Jane' }]);
vi.mock('@/lib/comments/mentionable', () => ({ mentionSuggestions }));
vi.mock('@/lib/comments/target', () => ({ commentSessionId: async () => 's1' }));
let paper: { foreign: boolean; access: { canComment: boolean } } | null = null;
vi.mock('@/lib/paper/access', () => ({ loadPaperAccess: async () => paper }));
let canView = false;
const canViewCommentTarget = vi.fn(async () => canView);
vi.mock('@/lib/sessions/comment-target', () => ({ canViewCommentTarget }));

const { GET } = await import('./route');
const get = (query: string) => GET(new NextRequest(`https://app.example/api/comments/mentionable?${query}`));

beforeEach(() => {
  user = { id: 'me', email: 'me@acme.com' };
  paper = null;
  canView = false;
  mentionSuggestions.mockClear();
});

describe('GET /api/comments/mentionable', () => {
  it('answers 401 signed out', async () => {
    user = null;
    expect((await get('messageId=m1')).status).toBe(401);
  });

  it('suggests people on a message the caller can view, through a share link too', async () => {
    canView = true;
    const res = await get('messageId=m1&shareId=sh1&q=ja');
    expect(await res.json()).toEqual({ people: [{ email: 'jane@acme.com', name: 'Jane' }] });
    expect(canViewCommentTarget).toHaveBeenCalledWith({ artifactId: null, messageId: 'm1', shareId: 'sh1' }, 'me', 'org');
    expect(mentionSuggestions).toHaveBeenCalledWith({ sessionId: 's1', orgId: 'org', userId: 'me', query: 'ja' });
  });

  it("answers 404 on a message or paper the caller can't comment on", async () => {
    expect((await get('artifactId=a1')).status).toBe(404);
    paper = { foreign: false, access: { canComment: false } };
    expect((await get('paperId=p1')).status).toBe(404);
    paper = { foreign: true, access: { canComment: true } };
    expect((await get('paperId=p1')).status).toBe(404);
    expect(mentionSuggestions).not.toHaveBeenCalled();
  });

  it('suggests people on a paper of the caller\'s org they may comment on', async () => {
    paper = { foreign: false, access: { canComment: true } };
    expect((await get('paperId=p1&q=')).status).toBe(200);
    expect(mentionSuggestions).toHaveBeenCalled();
  });

  it('answers 400 without a target', async () => {
    expect((await get('q=ja')).status).toBe(400);
  });
});
