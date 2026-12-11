'use client';

import { useComments } from '@/hooks/useComments';
import { cn } from '@/lib/utils';
import { openCommentCount } from '@/lib/comments/resolution';

interface MessageCommentButtonProps {
  messageId: string;
  shareId?: string;
  expanded: boolean;
  onToggle: () => void;
}

export function MessageCommentButton({ messageId, shareId, expanded, onToggle }: MessageCommentButtonProps) {
  const { comments } = useComments({ messageId, shareId });

  const commentCount = openCommentCount(comments);

  return (
    <button
      onClick={onToggle}
      className={cn(
        'inline-flex items-center gap-1 px-1.5 py-0.5 rounded text-xs transition-colors',
        'hover:bg-muted text-muted-foreground hover:text-foreground',
        expanded && 'bg-muted text-foreground',
        // Hover-gated when the count is zero means you can never start the
        // first thread on a phone.
        commentCount > 0
          ? 'opacity-100'
          : 'opacity-100 md:opacity-0 md:group-hover/collab:opacity-100 md:focus-visible:opacity-100'
      )}
    >
      <CommentIcon className="h-3.5 w-3.5" />
      {commentCount > 0 && (
        <span className="font-medium">{commentCount}</span>
      )}
    </button>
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
