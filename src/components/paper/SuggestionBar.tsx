'use client';

import { Check, Sparkles, X } from 'lucide-react';
import { Button } from '@/components/ui/button';
import { ASSISTANT_NAME, isAssistantAuthor } from '@/lib/paper/assistant';

/** The accept / reject strip on a suggested block (a chart, an image, a paragraph). */
export function BlockSuggestionBar({ kind, author, onResolve, canEdit }: { kind: 'insert' | 'delete'; author: string; onResolve: (accept: boolean) => void; canEdit: boolean }) {
  return (
    <div contentEditable={false} className="paper-suggestion-bar flex items-center gap-2 rounded-t-lg border-b border-violet-300/60 bg-violet-50 px-3 py-1.5 text-xs text-violet-900 dark:border-violet-500/30 dark:bg-violet-500/10 dark:text-violet-200">
      <Sparkles className="h-3.5 w-3.5" aria-hidden />
      <span className="flex-1">
        {isAssistantAuthor(author) ? ASSISTANT_NAME : author} suggests {kind === 'insert' ? 'adding this' : 'removing this'}
      </span>
      {canEdit && (
        <>
          <Button size="sm" variant="ghost" className="h-6 px-2 text-xs" onClick={() => onResolve(false)}>
            <X className="h-3 w-3" /> Reject
          </Button>
          <Button size="sm" className="h-6 px-2 text-xs" onClick={() => onResolve(true)}>
            <Check className="h-3 w-3" /> Accept
          </Button>
        </>
      )}
    </div>
  );
}
