'use client';

import { useEffect, useRef, useState } from 'react';
import { useComments } from '@/hooks/useComments';
import { useAuth } from '@/hooks/useAuth';
import { CommentItem } from './CommentItem';
import { MentionField } from './MentionField';
import { ComposerShell, ComposerField, ComposerToolbar, ComposerSend } from '@/components/chat/Composer';
import { cn } from '@/lib/utils';
import { openCommentCount } from '@/lib/comments/resolution';

interface CommentsPanelProps {
  artifactId?: string;
  messageId?: string;
  shareId?: string;
  initialCollapsed?: boolean;
  className?: string;
  /** A comment to open the panel at, scrolled to and highlighted (a notification's link). */
  focusCommentId?: string | null;
}

export function CommentsPanel({ artifactId, messageId, shareId, initialCollapsed = true, className, focusCommentId }: CommentsPanelProps) {
  const { comments, loading, addComment, addReply, editComment, deleteComment, resolveComment, reopenComment } = useComments({ artifactId, messageId, shareId }, { poll: true });
  const { user } = useAuth();
  const [newComment, setNewComment] = useState('');
  const [collapsed, setCollapsed] = useState(initialCollapsed && !focusCommentId);
  // A comment linked once the panel is up (a link followed on the same page) opens it too.
  const [expandedFor, setExpandedFor] = useState(focusCommentId);
  if (expandedFor !== focusCommentId) {
    setExpandedFor(focusCommentId);
    if (focusCommentId) setCollapsed(false);
  }
  const [submitting, setSubmitting] = useState(false);
  const [showResolved, setShowResolved] = useState(false);

  // The focused comment's thread, shown even when resolved.
  const focusedThread = focusCommentId
    ? comments.find(c => c.id === focusCommentId || c.replies?.some(r => r.id === focusCommentId))
    : undefined;
  const focusLoaded = focusedThread !== undefined;
  const scrolledTo = useRef<string | null>(null);
  useEffect(() => {
    if (!focusCommentId || !focusLoaded || scrolledTo.current === focusCommentId) return;
    const el = document.getElementById(`comment-${focusCommentId}`);
    if (!el) return;
    scrolledTo.current = focusCommentId;
    el.scrollIntoView({ behavior: 'smooth', block: 'center' });
    el.classList.add('bg-yellow-50', 'dark:bg-yellow-900/20');
    setTimeout(() => el.classList.remove('bg-yellow-50', 'dark:bg-yellow-900/20'), 3000);
  }, [focusCommentId, focusLoaded]);

  if (!artifactId && !messageId) return null;

  const openThreads = comments.filter(c => !c.resolved_at);
  const resolvedThreads = comments.filter(c => c.resolved_at);
  const visibleThreads = showResolved || focusedThread?.resolved_at ? comments : openThreads;

  const commentCount = openCommentCount(comments);

  const handleSubmit = async () => {
    if (!newComment.trim()) return;
    setSubmitting(true);
    try {
      await addComment(newComment.trim());
      setNewComment('');
    } catch (err) {
      console.error('Failed to add comment:', err);
    } finally {
      setSubmitting(false);
    }
  };

  const handleKeyDown = (e: React.KeyboardEvent) => {
    if (e.key === 'Enter' && (e.metaKey || e.ctrlKey)) {
      e.preventDefault();
      handleSubmit();
    }
  };

  return (
    <div className={cn('border-t', className)}>
      {/* Toggle header */}
      <button
        onClick={() => setCollapsed(!collapsed)}
        className="flex items-center justify-between w-full px-4 py-2 text-sm font-medium hover:bg-muted/50 transition-colors"
      >
        <div className="flex items-center gap-2">
          <CommentIcon className="h-4 w-4 text-muted-foreground" />
          <span>Comments</span>
          {commentCount > 0 && (
            <span className="text-xs text-muted-foreground bg-muted px-1.5 py-0.5 rounded-full">
              {commentCount}
            </span>
          )}
        </div>
        <ChevronIcon className={cn('h-4 w-4 text-muted-foreground transition-transform', !collapsed && 'rotate-180')} />
      </button>

      {!collapsed && (
        <div className="px-4 pb-3">
          {/* Comments list */}
          {loading ? (
            <p className="text-sm text-muted-foreground py-2">Loading comments...</p>
          ) : comments.length === 0 ? (
            <p className="text-sm text-muted-foreground py-2">No comments yet</p>
          ) : visibleThreads.length === 0 ? (
            <p className="text-sm text-muted-foreground py-2">No open comments</p>
          ) : (
            // A plain scroller: `max-h` on the Radix ScrollArea Root did
            // nothing (the Root has no overflow, and the Viewport's `size-full`
            // resolves to auto), so with a handful of comments the list
            // overflowed instead of scrolling and pushed the composer off the
            // bottom of the screen.
            <div className="max-h-[50dvh] md:max-h-64 overflow-y-auto overscroll-contain">
              <div className="space-y-3 py-2">
                {visibleThreads.map(comment => (
                  <CommentItem
                    key={comment.id}
                    comment={comment}
                    onReply={addReply}
                    onEdit={editComment}
                    onDelete={deleteComment}
                    onResolve={resolveComment}
                    onReopen={reopenComment}
                    mentionTarget={{ artifactId, messageId, shareId }}
                  />
                ))}
              </div>
            </div>
          )}

          {resolvedThreads.length > 0 && (
            <button
              onClick={() => setShowResolved(!showResolved)}
              className="text-xs text-muted-foreground hover:text-foreground py-1"
            >
              {showResolved
                ? 'Hide resolved'
                : `Show ${resolvedThreads.length} resolved ${resolvedThreads.length === 1 ? 'thread' : 'threads'}`}
            </button>
          )}

          {/* New comment input */}
          {user && (
            <ComposerShell className="mt-2">
              <MentionField
                as={ComposerField}
                target={{ artifactId, messageId, shareId }}
                value={newComment}
                onValueChange={setNewComment}
                onKeyDown={handleKeyDown}
                placeholder="Add a comment... (@ to mention someone)"
                rows={2}
                maxLength={2000}
              />
              <ComposerToolbar>
                <span className="pl-2 text-[11px] text-placeholder">
                  {newComment.length > 0 ? `${newComment.length}/2000` : 'Cmd+Enter to submit'}
                </span>
                <ComposerSend
                  className="ml-auto"
                  onClick={handleSubmit}
                  disabled={submitting || !newComment.trim()}
                  aria-label="Comment"
                  title="Comment"
                />
              </ComposerToolbar>
            </ComposerShell>
          )}
        </div>
      )}
    </div>
  );
}

function CommentIcon({ className }: { className?: string }) {
  return (
    <svg
      xmlns="http://www.w3.org/2000/svg"
      viewBox="0 0 24 24"
      fill="none"
      stroke="currentColor"
      strokeWidth="2"
      strokeLinecap="round"
      strokeLinejoin="round"
      className={className}
    >
      <path d="M21 15a2 2 0 0 1-2 2H7l-4 4V5a2 2 0 0 1 2-2h14a2 2 0 0 1 2 2z" />
    </svg>
  );
}

function ChevronIcon({ className }: { className?: string }) {
  return (
    <svg
      xmlns="http://www.w3.org/2000/svg"
      viewBox="0 0 24 24"
      fill="none"
      stroke="currentColor"
      strokeWidth="2"
      strokeLinecap="round"
      strokeLinejoin="round"
      className={className}
    >
      <path d="m6 9 6 6 6-6" />
    </svg>
  );
}
