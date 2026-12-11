// @vitest-environment jsdom
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { cleanup, fireEvent, render, screen, within } from '@testing-library/react';
import type { ArtifactComment } from '@/types';

/** The comments panel folds resolved threads away and leaves them out of its count. */

let comments: ArtifactComment[] = [];
vi.mock('@/hooks/useComments', () => ({
  useComments: () => ({
    comments,
    loading: false,
    addComment: vi.fn(),
    addReply: vi.fn(),
    editComment: vi.fn(),
    deleteComment: vi.fn(),
    resolveComment: vi.fn(),
    reopenComment: vi.fn(),
  }),
}));
vi.mock('@/hooks/useAuth', () => ({ useAuth: () => ({ user: null }) }));

const { CommentsPanel } = await import('./CommentsPanel');

const comment = (id: string, content: string, over: Partial<ArtifactComment> = {}): ArtifactComment => ({
  id, artifact_id: 'a1', message_id: null, user_id: 'u1', parent_id: null, content,
  created_at: '2026-01-15T12:00:00Z', updated_at: '2026-01-15T12:00:00Z', replies: [], ...over,
});
const OPEN = comment('c1', 'open thread', { replies: [comment('r1', 'open reply', { parent_id: 'c1' })] });
const RESOLVED = comment('c2', 'resolved thread', {
  resolved_at: '2026-01-15T13:00:00Z',
  replies: [comment('r2', 'resolved reply', { parent_id: 'c2' })],
});

beforeEach(() => {
  comments = [];
});

afterEach(() => {
  cleanup();
});

describe('CommentsPanel', () => {
  it('opens at a comment linked once it is up, as a link followed on the same page does', () => {
    comments = [OPEN];
    const scroll = vi.fn();
    Element.prototype.scrollIntoView = scroll;
    const { rerender } = render(<CommentsPanel artifactId="a1" />);
    expect(screen.queryByText('open reply')).toBeNull();
    rerender(<CommentsPanel artifactId="a1" focusCommentId="r1" />);
    expect(screen.getByText('open reply')).toBeTruthy();
    expect(scroll).toHaveBeenCalled();
  });

  it('hides resolved threads behind a toggle that counts them', () => {
    comments = [OPEN, RESOLVED];
    render(<CommentsPanel artifactId="a1" initialCollapsed={false} />);
    expect(screen.getByText('open thread')).toBeTruthy();
    expect(screen.queryByText('resolved thread')).toBeNull();
    expect(screen.getByRole('button', { name: 'Show 1 resolved thread' })).toBeTruthy();
  });

  it('shows resolved threads once the toggle is clicked', () => {
    comments = [OPEN, RESOLVED];
    render(<CommentsPanel artifactId="a1" initialCollapsed={false} />);
    fireEvent.click(screen.getByRole('button', { name: 'Show 1 resolved thread' }));
    expect(screen.getByText('resolved thread')).toBeTruthy();
    expect(screen.getByRole('button', { name: 'Hide resolved' })).toBeTruthy();
  });

  it('says there are no open comments when every thread is resolved', () => {
    comments = [RESOLVED];
    render(<CommentsPanel artifactId="a1" initialCollapsed={false} />);
    expect(screen.getByText('No open comments')).toBeTruthy();
  });

  it('counts open threads and their replies in the header, not resolved ones', () => {
    comments = [OPEN, RESOLVED];
    render(<CommentsPanel artifactId="a1" />);
    const header = screen.getByRole('button', { name: /^Comments/ });
    expect(within(header).getByText('2')).toBeTruthy();
  });
});
