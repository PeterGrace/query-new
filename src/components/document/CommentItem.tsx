'use client';

import { useState } from 'react';
import { ArtifactComment } from '@/types';
import { Button } from '@/components/ui/button';
import { ComposerShell, ComposerField, ComposerToolbar, ComposerSend } from '@/components/chat/Composer';
import { cn } from '@/lib/utils';
import { splitMentions } from '@/lib/comments/mentions';
import { MentionField, type MentionTarget } from './MentionField';
import { formatDate } from '@/lib/format-date';

interface CommentItemProps {
  comment: ArtifactComment;
  onReply?: (parentId: string, content: string) => Promise<void>;
  onEdit?: (commentId: string, content: string) => Promise<void>;
  onDelete?: (commentId: string) => Promise<void>;
  onResolve?: (commentId: string) => Promise<void>;
  onReopen?: (commentId: string) => Promise<void>;
  isReply?: boolean;
  /** For a reply: whether its thread is resolved. */
  threadResolved?: boolean;
  /** What the comment is on, for the @ list of its edit and reply boxes. */
  mentionTarget?: MentionTarget;
}

export function CommentItem({
  comment,
  onReply,
  onEdit,
  onDelete,
  onResolve,
  onReopen,
  isReply = false,
  threadResolved = false,
  mentionTarget = {},
}: CommentItemProps) {
  const [isEditing, setIsEditing] = useState(false);
  const [isReplying, setIsReplying] = useState(false);
  const [editContent, setEditContent] = useState(comment.content);
  const [replyContent, setReplyContent] = useState('');
  const [submitting, setSubmitting] = useState(false);

  const isOwner = !!comment.can_edit;
  // DELETE removes only this row and GET nests replies under top-level
  // comments it returns, so deleting a thread with replies would hide
  // everyone else's replies for good.
  const hasReplies = !isReply && (comment.replies?.length ?? 0) > 0;
  const isResolved = !isReply && !!comment.resolved_at;
  const inResolvedThread = isReply ? threadResolved : isResolved;

  // Resolving closes an open reply or edit form and drops its draft, so
  // reopening the thread doesn't bring back a stale one. Adjusted during
  // render, not in an effect, so the form never paints on a resolved thread.
  const [wasResolved, setWasResolved] = useState(inResolvedThread);
  if (inResolvedThread !== wasResolved) {
    setWasResolved(inResolvedThread);
    if (inResolvedThread) {
      setIsReplying(false);
      setReplyContent('');
      setIsEditing(false);
      setEditContent(comment.content);
    }
  }
  const canResolve = !isReply && !!comment.can_resolve;
  const initials = (comment.user_email || 'U')
    .split('@')[0]
    .slice(0, 2)
    .toUpperCase();

  const handleEdit = async () => {
    if (!editContent.trim()) return;
    setSubmitting(true);
    try {
      await onEdit?.(comment.id, editContent.trim());
      setIsEditing(false);
    } catch (err) {
      console.error('Failed to edit comment:', err);
    } finally {
      setSubmitting(false);
    }
  };

  const handleReply = async () => {
    if (!replyContent.trim()) return;
    setSubmitting(true);
    try {
      await onReply?.(comment.id, replyContent.trim());
      setReplyContent('');
      setIsReplying(false);
    } catch (err) {
      console.error('Failed to reply:', err);
    } finally {
      setSubmitting(false);
    }
  };

  const handleResolution = async () => {
    setSubmitting(true);
    try {
      await (isResolved ? onReopen : onResolve)?.(comment.id);
    } catch (err) {
      console.error(isResolved ? 'Failed to reopen thread:' : 'Failed to resolve thread:', err);
    } finally {
      setSubmitting(false);
    }
  };

  const formatTime = (ts: string) => {
    const d = new Date(ts);
    const now = new Date();
    const diffMs = now.getTime() - d.getTime();
    const diffMins = Math.floor(diffMs / 60000);
    if (diffMins < 1) return 'just now';
    if (diffMins < 60) return `${diffMins}m ago`;
    const diffHours = Math.floor(diffMs / 3600000);
    if (diffHours < 24) return `${diffHours}h ago`;
    return formatDate(d, now);
  };

  return (
    <div id={`comment-${comment.id}`} className={cn('group', isReply && 'ml-8')}>
      {isResolved && (
        <div className="flex items-center gap-2 mb-1 text-xs text-muted-foreground">
          <span>
            Resolved by {comment.resolved_by_email?.split('@')[0] || 'someone'} · {formatTime(comment.resolved_at!)}
          </span>
          {canResolve && onReopen && (
            <button onClick={handleResolution} disabled={submitting} className="hover:text-foreground">
              Reopen
            </button>
          )}
        </div>
      )}
      <div className={cn('flex gap-2', isResolved && 'opacity-60')}>
        {/* Avatar */}
        <div className="flex-shrink-0 h-7 w-7 rounded-full bg-muted flex items-center justify-center text-[10px] font-medium text-muted-foreground">
          {initials}
        </div>

        <div className="flex-1 min-w-0">
          {/* Header */}
          <div className="flex items-center gap-2">
            <span className="text-sm font-medium truncate">
              {comment.user_email?.split('@')[0] || 'User'}
            </span>
            <span className="text-xs text-muted-foreground">
              {formatTime(comment.created_at)}
            </span>
          </div>

          {/* Content */}
          {isEditing ? (
            <ComposerShell className="mt-1">
              <MentionField
                as={ComposerField}
                target={mentionTarget}
                value={editContent}
                onValueChange={setEditContent}
                aria-label="Edit comment"
                rows={2}
                maxLength={2000}
              />
              <ComposerToolbar className="justify-end">
                <Button size="sm" variant="ghost" onClick={() => { setIsEditing(false); setEditContent(comment.content); }}>
                  Cancel
                </Button>
                <ComposerSend onClick={handleEdit} disabled={submitting} aria-label="Save" title="Save" />
              </ComposerToolbar>
            </ComposerShell>
          ) : (
            <p className="text-sm text-foreground mt-0.5 whitespace-pre-wrap break-words">
              {splitMentions(comment.content).map((part, i) =>
                part.mention ? (
                  <span key={i} className="font-medium text-primary-text" title={part.mention}>{part.text}</span>
                ) : (
                  part.text
                )
              )}
            </p>
          )}

          {/* Actions. Reply/Edit/Delete used to be hover-only, so on a phone
              you could read a comment thread but never take part in one. */}
          {!isEditing && (
            <div className="flex items-center gap-3 mt-0.5 opacity-100 md:gap-2 md:opacity-0 md:group-hover:opacity-100 md:group-focus-within:opacity-100 transition-opacity">
              {!isReply && !isResolved && onReply && (
                <button
                  onClick={() => setIsReplying(!isReplying)}
                  className="text-xs text-muted-foreground hover:text-foreground"
                >
                  Reply
                </button>
              )}
              {!isResolved && canResolve && onResolve && (
                <button
                  onClick={handleResolution}
                  disabled={submitting}
                  className="text-xs text-muted-foreground hover:text-foreground"
                >
                  Resolve
                </button>
              )}
              {/* The API answers 409 to an edit in a resolved thread. */}
              {isOwner && onEdit && !inResolvedThread && (
                <button
                  onClick={() => setIsEditing(true)}
                  className="text-xs text-muted-foreground hover:text-foreground"
                >
                  Edit
                </button>
              )}
              {isOwner && !hasReplies && onDelete && (
                <button
                  onClick={() => onDelete(comment.id)}
                  className="text-xs text-muted-foreground hover:text-destructive"
                >
                  Delete
                </button>
              )}
            </div>
          )}

          {/* Reply input */}
          {isReplying && (
            <ComposerShell className="mt-2">
              <MentionField
                as={ComposerField}
                target={mentionTarget}
                value={replyContent}
                onValueChange={setReplyContent}
                placeholder="Write a reply..."
                rows={2}
                maxLength={2000}
                autoFocus
              />
              <ComposerToolbar className="justify-end">
                <Button size="sm" variant="ghost" onClick={() => { setIsReplying(false); setReplyContent(''); }}>
                  Cancel
                </Button>
                <ComposerSend onClick={handleReply} disabled={submitting || !replyContent.trim()} aria-label="Reply" title="Reply" />
              </ComposerToolbar>
            </ComposerShell>
          )}

          {/* Nested replies */}
          {comment.replies && comment.replies.length > 0 && (
            <div className="mt-2 space-y-2">
              {comment.replies.map(reply => (
                <CommentItem
                  key={reply.id}
                  comment={reply}
                  onEdit={onEdit}
                  onDelete={onDelete}
                  isReply
                  threadResolved={isResolved}
                  mentionTarget={mentionTarget}
                />
              ))}
            </div>
          )}
        </div>
      </div>
    </div>
  );
}
