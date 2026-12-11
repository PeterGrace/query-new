'use client';

import { useEffect, useState } from 'react';
import type { Editor } from '@tiptap/react';
import { MessageSquare } from 'lucide-react';
import { cn } from '@/lib/utils';

// Comment bubbles in the right margin, level with the text they're on, as in
// Notion and Google Docs: the comments are visible without opening the panel.

interface Thread {
  id: string;
  count: number;
}

interface Placed extends Thread {
  top: number;
}

const BUBBLE_HEIGHT = 26;

export function PaperCommentMargin({ editor, root, threads, activeThreadId, onOpen }: {
  editor: Editor | null;
  /** The positioned element the bubbles are placed in (the article). */
  root: HTMLElement | null;
  threads: Thread[];
  activeThreadId: string | null;
  onOpen: (threadId: string) => void;
}) {
  const [placed, setPlaced] = useState<Placed[]>([]);

  useEffect(() => {
    if (!editor || !root) return;
    let frame = 0;
    const measure = () => {
      cancelAnimationFrame(frame);
      frame = requestAnimationFrame(() => {
        const base = root.getBoundingClientRect().top;
        const out: Placed[] = [];
        for (const t of threads) {
          const anchor = root.querySelector(`[data-comment="${CSS.escape(t.id)}"]`);
          if (!anchor) continue;
          out.push({ ...t, top: anchor.getBoundingClientRect().top - base });
        }
        // In reading order; bubbles on the same line stack downwards.
        out.sort((a, b) => a.top - b.top);
        for (let i = 1; i < out.length; i++) out[i].top = Math.max(out[i].top, out[i - 1].top + BUBBLE_HEIGHT + 2);
        setPlaced(out);
      });
    };
    measure();
    editor.on('update', measure);
    const resize = new ResizeObserver(measure);
    resize.observe(root);
    return () => {
      cancelAnimationFrame(frame);
      editor.off('update', measure);
      resize.disconnect();
    };
  }, [editor, root, threads]);

  return (
    <div className="pointer-events-none absolute inset-y-0 right-0 hidden w-10 md:block" aria-label="Comments">
      {placed.map((t) => (
        <button
          key={t.id}
          type="button"
          style={{ top: t.top, height: BUBBLE_HEIGHT }}
          onClick={() => onOpen(t.id)}
          title={`${t.count} comment${t.count === 1 ? '' : 's'}`}
          className={cn(
            'pointer-events-auto absolute right-1 flex items-center gap-1 rounded-full border bg-background px-1.5 text-xs text-muted-foreground shadow-sm transition-colors hover:border-amber-400 hover:text-foreground',
            activeThreadId === t.id && 'border-amber-400 bg-amber-50 text-foreground dark:bg-amber-500/10',
          )}
        >
          <MessageSquare className="h-3 w-3" />
          {t.count}
        </button>
      ))}
    </div>
  );
}
