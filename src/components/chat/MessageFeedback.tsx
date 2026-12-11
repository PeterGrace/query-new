'use client';

import { useState } from 'react';
import { cn } from '@/lib/utils';
import { Button } from '@/components/ui/button';
import { Input } from '@/components/ui/input';

interface MessageFeedbackProps {
  messageId: string;
  currentRating?: 'positive' | 'negative';
  onSubmit: (messageId: string, rating: 'positive' | 'negative', comment?: string) => void;
  onRemove: (messageId: string) => void;
}

export function MessageFeedback({ messageId, currentRating, onSubmit, onRemove }: MessageFeedbackProps) {
  const [showComment, setShowComment] = useState(false);
  const [comment, setComment] = useState('');

  const handleClick = (rating: 'positive' | 'negative') => {
    if (currentRating === rating) {
      onRemove(messageId);
      setShowComment(false);
      setComment('');
      return;
    }

    if (rating === 'negative') {
      onSubmit(messageId, rating);
      setShowComment(true);
    } else {
      onSubmit(messageId, rating);
      setShowComment(false);
      setComment('');
    }
  };

  const handleSubmitComment = () => {
    if (comment.trim()) {
      onSubmit(messageId, 'negative', comment.trim());
    }
    setShowComment(false);
    setComment('');
  };

  return (
    <div className="flex flex-col gap-1.5">
      <div className="flex items-center gap-1">
        <Button
          variant="toolbar"
          size="icon-xs"
          onClick={() => handleClick('positive')}
          // The action row's muted tone, like the pills beside it.
          className={cn(
            'text-muted-foreground',
            currentRating === 'positive' &&
              'bg-green-100 dark:bg-green-900/40 text-green-700 dark:text-green-400 hover:bg-green-100 dark:hover:bg-green-900/40',
          )}
          title="Good response"
        >
          <ThumbsUpIcon className="size-3.5" />
        </Button>
        <Button
          variant="toolbar"
          size="icon-xs"
          onClick={() => handleClick('negative')}
          className={cn(
            'text-muted-foreground',
            currentRating === 'negative' &&
              'bg-destructive/15 text-destructive hover:bg-destructive/15',
          )}
          title="Bad response"
        >
          <ThumbsDownIcon className="size-3.5" />
        </Button>
      </div>

      {showComment && currentRating === 'negative' && (
        <div className="flex items-center gap-2 max-w-sm">
          <Input
            autoFocus
            type="text"
            value={comment}
            onChange={(e) => setComment(e.target.value)}
            onKeyDown={(e) => { if (e.key === 'Enter') handleSubmitComment(); }}
            placeholder="What was wrong? (optional)"
            maxLength={500}
            className="h-8 flex-1"
          />
          <button
            onClick={handleSubmitComment}
            className="text-xs text-muted-foreground hover:text-foreground"
          >
            Submit
          </button>
        </div>
      )}
    </div>
  );
}

function ThumbsUpIcon({ className }: { className?: string }) {
  return (
    <svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2" strokeLinecap="round" strokeLinejoin="round" className={className}>
      <path d="M7 10v12" />
      <path d="M15 5.88 14 10h5.83a2 2 0 0 1 1.92 2.56l-2.33 8A2 2 0 0 1 17.5 22H4a2 2 0 0 1-2-2v-8a2 2 0 0 1 2-2h2.76a2 2 0 0 0 1.79-1.11L12 2h0a3.13 3.13 0 0 1 3 3.88Z" />
    </svg>
  );
}

function ThumbsDownIcon({ className }: { className?: string }) {
  return (
    <svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2" strokeLinecap="round" strokeLinejoin="round" className={className}>
      <path d="M17 14V2" />
      <path d="M9 18.12 10 14H4.17a2 2 0 0 1-1.92-2.56l2.33-8A2 2 0 0 1 6.5 2H20a2 2 0 0 1 2 2v8a2 2 0 0 1-2 2h-2.76a2 2 0 0 0-1.79 1.11L12 22h0a3.13 3.13 0 0 1-3-3.88Z" />
    </svg>
  );
}
