import { describe, expect, it } from 'vitest';
import type { SessionAccess } from '@/lib/sessions/access';
import type { ArtifactComment } from '@/types';
import { canResolveThread, openCommentCount } from './resolution';

const access = (role: SessionAccess['role'], canView = true) => ({ role, canView }) as SessionAccess;

describe('canResolveThread', () => {
  it('lets the author resolve their own thread with view access only', () => {
    expect(canResolveThread(access('viewer'), 'me', 'me')).toBe(true);
  });

  it("lets an owner or editor resolve anyone's thread", () => {
    expect(canResolveThread(access('owner'), 'them', 'me')).toBe(true);
    expect(canResolveThread(access('editor'), 'them', 'me')).toBe(true);
  });

  it("refuses a viewer resolving someone else's thread", () => {
    expect(canResolveThread(access('viewer'), 'them', 'me')).toBe(false);
  });

  it('refuses anyone who cannot view the session, the author included', () => {
    expect(canResolveThread(access(null, false), 'me', 'me')).toBe(false);
    expect(canResolveThread(null, 'me', 'me')).toBe(false);
  });
});

describe('openCommentCount', () => {
  const thread = (over: Partial<ArtifactComment>): ArtifactComment => ({
    id: 'c', artifact_id: null, message_id: 'm', user_id: 'u', parent_id: null, content: 'x',
    created_at: '2026-01-01T00:00:00Z', updated_at: '2026-01-01T00:00:00Z', ...over,
  });

  it('counts open threads with their replies and leaves resolved threads out', () => {
    const reply = thread({ id: 'r', parent_id: 'c1' });
    expect(
      openCommentCount([
        thread({ id: 'c1', replies: [reply, reply] }),
        thread({ id: 'c2', resolved_at: '2026-01-02T00:00:00Z', replies: [reply] }),
      ]),
    ).toBe(3);
  });
});
