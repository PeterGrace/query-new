'use client';

import { useState } from 'react';
import { ChevronDown, ChevronsDown, ChevronsUp, ChevronUp, List, type LucideIcon } from 'lucide-react';
import { Button } from '@/components/ui/button';
import { Popover, PopoverContent, PopoverTrigger } from '@/components/ui/popover';
import { cn } from '@/lib/utils';
import type { ContentsEntry } from '@/lib/chat/answer-outline';
import type { ConversationPosition } from '@/hooks/useAnswerNavigation';
import { ConversationContents } from './ConversationContents';

/**
 * The conversation's controls, floating just above the composer: to the top,
 * up a message, the contents, down a message, and to the bottom. The contents
 * open above the pill, and choosing an entry goes there and closes them. A
 * jump that can't move is marked disabled but keeps focus: Top, say, can't
 * move once used, and a truly disabled button would drop the keyboard's place.
 */
export function ConversationNav({
  position,
  contents,
  onTop,
  onPrev,
  onNext,
  onBottom,
  onSelect,
  className,
}: {
  position: ConversationPosition;
  contents: ContentsEntry[];
  onTop: () => void;
  onPrev: () => void;
  onNext: () => void;
  onBottom: () => void;
  onSelect: (answer: number, section?: number) => void;
  className?: string;
}) {
  const [open, setOpen] = useState(false);
  const { atTop, atBottom, hasPrev, hasNext } = position;

  return (
    <div
      role="group"
      aria-label="Move through the conversation"
      className={cn('flex items-center gap-0.5 rounded-full border border-border bg-background p-1 shadow-md', className)}
    >
      <Jump icon={ChevronsUp} label="Scroll to top" onClick={onTop} disabled={atTop} />
      <Jump icon={ChevronUp} label="Previous message" onClick={onPrev} disabled={atTop || !hasPrev} />
      <Popover open={open} onOpenChange={setOpen}>
        <PopoverTrigger asChild>
          <Jump icon={List} label="Contents" disabled={contents.length === 0} pressed={open} />
        </PopoverTrigger>
        <PopoverContent side="top" align="center" sideOffset={10} className="w-80 p-0">
          <ConversationContents
            entries={contents}
            position={position}
            onSelect={(answer, section) => {
              setOpen(false);
              onSelect(answer, section);
            }}
            className="max-h-[min(28rem,60dvh)] overflow-y-auto overscroll-contain p-3"
          />
        </PopoverContent>
      </Popover>
      <Jump icon={ChevronDown} label="Next message" onClick={onNext} disabled={atBottom || !hasNext} />
      <Jump icon={ChevronsDown} label="Scroll to bottom" onClick={onBottom} disabled={atBottom} />
    </div>
  );
}

function Jump({
  icon: Icon,
  label,
  pressed,
  disabled = false,
  onClick,
  ...props
}: { icon: LucideIcon; label: string; pressed?: boolean } & Omit<React.ComponentProps<typeof Button>, 'children'>) {
  return (
    <Button
      variant="ghost"
      size="icon-sm"
      aria-label={label}
      title={label}
      aria-disabled={disabled || undefined}
      className={cn(
        'rounded-full text-muted-foreground hover:text-foreground aria-disabled:cursor-default aria-disabled:opacity-30 aria-disabled:hover:bg-transparent aria-disabled:hover:text-muted-foreground',
        pressed && 'bg-accent text-foreground',
      )}
      {...props}
      // Disabled, a click does nothing, not even open the contents (as their trigger).
      onClick={(event) => {
        if (disabled) event.preventDefault();
        else onClick?.(event);
      }}
    >
      <Icon aria-hidden className="size-4" />
    </Button>
  );
}
