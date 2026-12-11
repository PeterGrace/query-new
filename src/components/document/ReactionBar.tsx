'use client';

import { useReactions } from '@/hooks/useReactions';
import { EmojiPicker } from './EmojiPicker';
import { cn } from '@/lib/utils';

interface ReactionBarProps {
  artifactId?: string;
  messageId?: string;
  shareId?: string;
  compact?: boolean;
  className?: string;
}

export function ReactionBar({ artifactId, messageId, shareId, compact, className }: ReactionBarProps) {
  const { summaries, toggleReaction } = useReactions({ artifactId, messageId, shareId });

  if (!artifactId && !messageId) return null;

  const hasReactions = summaries.length > 0;

  return (
    <div className={cn('flex items-center gap-1.5 flex-wrap min-w-0', className)}>
      {summaries.map(summary => (
        <button
          key={summary.emoji}
          onClick={() => toggleReaction(summary.emoji)}
          className={cn(
            'inline-flex items-center gap-1 px-2 py-0.5 rounded-full text-sm border transition-colors',
            summary.has_reacted
              ? 'bg-blue-50 dark:bg-blue-900/30 border-blue-200 dark:border-blue-800 text-blue-700 dark:text-blue-300'
              : 'bg-muted/50 border-transparent hover:border-muted-foreground/20'
          )}
        >
          <span>{summary.emoji}</span>
          <span className="text-xs font-medium">{summary.count}</span>
        </button>
      ))}
      {/* Same as the comment button: hover-gated, so on touch there was no way
          to add the first reaction. */}
      <div className={cn(compact && !hasReactions && 'opacity-100 md:opacity-0 md:group-hover/collab:opacity-100 md:focus-within:opacity-100 transition-opacity')}>
        <EmojiPicker onSelect={toggleReaction} />
      </div>
    </div>
  );
}
