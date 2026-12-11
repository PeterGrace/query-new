// @vitest-environment jsdom
import { afterEach, describe, expect, it, vi } from 'vitest';
import { cleanup, fireEvent, render, screen } from '@testing-library/react';
import type { ArtifactComment } from '@/types';
import { CommentItem } from './CommentItem';

/** A comment thread's resolve/reopen and edit/delete controls, and mention highlighting. */

const THREAD: ArtifactComment = {
  id: 'c1',
  artifact_id: 'a1',
  message_id: null,
  user_id: 'author',
  parent_id: null,
  content: 'Ping @jane@acme.com about this',
  created_at: '2026-01-15T12:00:00Z',
  updated_at: '2026-01-15T12:00:00Z',
  user_email: 'author@acme.com',
  can_resolve: true,
  replies: [],
};
const RESOLVED: ArtifactComment = { ...THREAD, resolved_at: '2026-01-15T12:00:00Z', resolved_by: 'u2', resolved_by_email: 'sam@acme.com' };

afterEach(() => {
  cleanup();
});

describe('CommentItem', () => {
  it('resolves an open thread the caller may resolve', () => {
    const onResolve = vi.fn(async () => {});
    render(<CommentItem comment={THREAD} onResolve={onResolve} onReopen={vi.fn()} />);
    fireEvent.click(screen.getByRole('button', { name: 'Resolve' }));
    expect(onResolve).toHaveBeenCalledWith('c1');
  });

  it('offers no Resolve when the caller may not resolve the thread', () => {
    render(<CommentItem comment={{ ...THREAD, can_resolve: false }} onResolve={vi.fn()} />);
    expect(screen.queryByRole('button', { name: 'Resolve' })).toBeNull();
  });

  it('shows who resolved a thread', () => {
    render(<CommentItem comment={RESOLVED} />);
    expect(screen.getByText(/Resolved by sam/)).toBeTruthy();
  });

  it('reopens a resolved thread the caller may resolve', () => {
    const onReopen = vi.fn(async () => {});
    render(<CommentItem comment={RESOLVED} onResolve={vi.fn()} onReopen={onReopen} />);
    fireEvent.click(screen.getByRole('button', { name: 'Reopen' }));
    expect(onReopen).toHaveBeenCalledWith('c1');
  });

  it('offers Edit on a comment the caller wrote', () => {
    render(<CommentItem comment={{ ...THREAD, can_edit: true }} onEdit={vi.fn()} onDelete={vi.fn()} />);
    expect(screen.getByRole('button', { name: 'Edit' })).toBeTruthy();
  });

  it('deletes a comment the caller wrote', () => {
    const onDelete = vi.fn(async () => {});
    render(<CommentItem comment={{ ...THREAD, can_edit: true }} onEdit={vi.fn()} onDelete={onDelete} />);
    fireEvent.click(screen.getByRole('button', { name: 'Delete' }));
    expect(onDelete).toHaveBeenCalledWith('c1');
  });

  it("offers no Delete on the caller's thread once someone has replied", () => {
    const reply = { ...THREAD, id: 'r1', parent_id: 'c1', content: 'a reply', can_edit: false, replies: undefined };
    render(<CommentItem comment={{ ...THREAD, can_edit: true, replies: [reply] }} onEdit={vi.fn()} onDelete={vi.fn()} />);
    expect(screen.queryByRole('button', { name: 'Delete' })).toBeNull();
  });

  it('offers Delete on a reply the caller wrote', () => {
    const reply = { ...THREAD, id: 'r1', parent_id: 'c1', content: 'my reply', can_edit: true, replies: undefined };
    render(<CommentItem comment={{ ...THREAD, can_edit: false, replies: [reply] }} onEdit={vi.fn()} onDelete={vi.fn()} />);
    expect(screen.getAllByRole('button', { name: 'Delete' })).toHaveLength(1);
  });

  it("offers no Edit or Delete on someone else's comment", () => {
    render(<CommentItem comment={{ ...THREAD, can_edit: false }} onEdit={vi.fn()} onDelete={vi.fn()} />);
    expect(screen.queryByRole('button', { name: 'Edit' })).toBeNull();
    expect(screen.queryByRole('button', { name: 'Delete' })).toBeNull();
  });

  it('offers Edit on a reply the caller wrote under a thread they did not', () => {
    const thread = { ...THREAD, can_edit: false, replies: [{ ...THREAD, id: 'r1', parent_id: 'c1', content: 'my reply', can_edit: true, replies: undefined }] };
    render(<CommentItem comment={thread} onEdit={vi.fn()} onDelete={vi.fn()} />);
    expect(screen.getAllByRole('button', { name: 'Edit' })).toHaveLength(1);
  });

  it('offers no Reopen when the caller may not resolve the thread', () => {
    render(<CommentItem comment={{ ...RESOLVED, can_resolve: false }} onReopen={vi.fn()} />);
    expect(screen.queryByRole('button', { name: 'Reopen' })).toBeNull();
  });

  it('offers no Reply on a resolved thread', () => {
    render(<CommentItem comment={RESOLVED} onReply={vi.fn()} />);
    expect(screen.queryByRole('button', { name: 'Reply' })).toBeNull();
  });

  it('closes an open reply form when the thread is resolved', () => {
    const { rerender } = render(<CommentItem comment={THREAD} onReply={vi.fn()} />);
    fireEvent.click(screen.getByRole('button', { name: 'Reply' }));
    expect(screen.getByPlaceholderText('Write a reply...')).toBeTruthy();
    rerender(<CommentItem comment={RESOLVED} onReply={vi.fn()} />);
    expect(screen.queryByPlaceholderText('Write a reply...')).toBeNull();
  });

  it('keeps the reply form closed when a resolved thread is reopened', () => {
    const { rerender } = render(<CommentItem comment={THREAD} onReply={vi.fn()} />);
    fireEvent.click(screen.getByRole('button', { name: 'Reply' }));
    rerender(<CommentItem comment={RESOLVED} onReply={vi.fn()} />);
    rerender(<CommentItem comment={THREAD} onReply={vi.fn()} />);
    expect(screen.queryByPlaceholderText('Write a reply...')).toBeNull();
  });

  it('drops the reply draft when the thread is resolved', () => {
    const { rerender } = render(<CommentItem comment={THREAD} onReply={vi.fn()} />);
    fireEvent.click(screen.getByRole('button', { name: 'Reply' }));
    fireEvent.change(screen.getByPlaceholderText('Write a reply...'), { target: { value: 'stale draft' } });
    rerender(<CommentItem comment={RESOLVED} onReply={vi.fn()} />);
    rerender(<CommentItem comment={THREAD} onReply={vi.fn()} />);
    fireEvent.click(screen.getByRole('button', { name: 'Reply' }));
    expect((screen.getByPlaceholderText('Write a reply...') as HTMLTextAreaElement).value).toBe('');
  });

  it('offers Edit to the author of a comment in an open thread', () => {
    render(<CommentItem comment={{ ...THREAD, can_edit: true }} onEdit={vi.fn()} />);
    expect(screen.getByRole('button', { name: 'Edit' })).toBeTruthy();
  });

  it('offers no Edit on a resolved thread', () => {
    render(<CommentItem comment={{ ...RESOLVED, can_edit: true }} onEdit={vi.fn()} />);
    expect(screen.queryByRole('button', { name: 'Edit' })).toBeNull();
  });

  it('offers no Edit on a reply in a resolved thread', () => {
    const reply: ArtifactComment = { ...THREAD, id: 'r1', parent_id: 'c1', user_id: 'replier', can_resolve: undefined, can_edit: true };
    render(<CommentItem comment={{ ...RESOLVED, replies: [reply] }} onEdit={vi.fn()} />);
    expect(screen.queryByRole('button', { name: 'Edit' })).toBeNull();
  });

  it('closes an open edit form and drops its draft when the thread is resolved', () => {
    const { rerender } = render(<CommentItem comment={{ ...THREAD, can_edit: true }} onEdit={vi.fn()} />);
    fireEvent.click(screen.getByRole('button', { name: 'Edit' }));
    fireEvent.change(screen.getByDisplayValue(THREAD.content), { target: { value: 'stale draft' } });
    rerender(<CommentItem comment={{ ...RESOLVED, can_edit: true }} onEdit={vi.fn()} />);
    rerender(<CommentItem comment={{ ...THREAD, can_edit: true }} onEdit={vi.fn()} />);
    expect(screen.queryByDisplayValue('stale draft')).toBeNull();
    fireEvent.click(screen.getByRole('button', { name: 'Edit' }));
    expect(screen.getByDisplayValue(THREAD.content)).toBeTruthy();
  });

  it('highlights a mention in the comment text', () => {
    render(<CommentItem comment={THREAD} />);
    const mention = screen.getByText('@jane@acme.com');
    expect(mention.tagName).toBe('SPAN');
    expect(mention.parentElement?.textContent).toBe('Ping @jane@acme.com about this');
  });
});
