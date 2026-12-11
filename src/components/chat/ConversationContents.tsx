'use client';

import { useEffect, useRef } from 'react';
import { cn } from '@/lib/utils';
import type { ContentsEntry } from '@/lib/chat/answer-outline';
import type { ConversationPosition } from '@/hooks/useAnswerNavigation';

/**
 * The conversation's table of contents: each answer under its title, and the
 * sections of the one being read beneath it. The entry being read is marked
 * (`aria-current="location"`), and choosing an entry scrolls to it. When
 * `className` makes it scroll (as in the conversation's contents popup), it
 * opens on the current entry and keeps it in view.
 */
export function ConversationContents({
  entries,
  position,
  onSelect,
  className,
}: {
  entries: ContentsEntry[];
  position: Pick<ConversationPosition, 'answer' | 'section'>;
  onSelect: (answer: number, section?: number) => void;
  className?: string;
}) {
  const ref = useRef<HTMLElement>(null);

  // Keep the current entry in view in a long list, without scrolling anything
  // but the list itself.
  useEffect(() => {
    const nav = ref.current;
    const item = nav?.querySelector<HTMLElement>('[aria-current="location"]');
    if (!nav || !item || nav.scrollHeight <= nav.clientHeight) return;
    // The nav is positioned, so offsetTop is measured from its top.
    const top = item.offsetTop;
    if (top < nav.scrollTop || top + item.offsetHeight > nav.scrollTop + nav.clientHeight) {
      nav.scrollTop = top - nav.clientHeight / 3;
    }
  }, [position.answer, position.section]);

  return (
    <nav ref={ref} aria-label="Conversation contents" className={cn('relative text-sm', className)}>
      <p className="mb-2 pl-3 text-xs font-medium text-muted-foreground">Contents</p>
      <ol className="border-l border-border">
        {entries.map((entry) => {
          const reading = entry.number === position.answer;
          return (
            <li key={entry.number}>
              <ContentsLink
                label={entry.label}
                current={reading && position.section === null}
                emphasis={reading}
                onClick={() => onSelect(entry.number)}
              />
              {reading && entry.sections.length > 0 && (
                <ol className="pb-1">
                  {entry.sections.map((section, i) => (
                    <li key={`${i}-${section}`}>
                      <ContentsLink
                        label={section}
                        current={position.section === i}
                        nested
                        onClick={() => onSelect(entry.number, i)}
                      />
                    </li>
                  ))}
                </ol>
              )}
            </li>
          );
        })}
      </ol>
    </nav>
  );
}

function ContentsLink({
  label,
  current,
  emphasis = false,
  nested = false,
  onClick,
}: {
  label: string;
  current: boolean;
  emphasis?: boolean;
  nested?: boolean;
  onClick: () => void;
}) {
  return (
    <button
      type="button"
      onClick={onClick}
      aria-current={current ? 'location' : undefined}
      title={label}
      className={cn(
        // The marker sits on the list's rule, so the place being read shows on one line.
        '-ml-px block w-full rounded-r-md border-l-2 py-1 pr-2 text-left leading-snug outline-none transition-colors focus-visible:ring-2 focus-visible:ring-ring',
        nested ? 'pl-6 text-[13px]' : 'pl-3',
        current ? 'border-primary text-foreground' : 'border-transparent text-muted-foreground hover:text-foreground',
        (current || emphasis) && 'font-medium text-foreground',
      )}
    >
      <span className="line-clamp-2">{label}</span>
    </button>
  );
}
