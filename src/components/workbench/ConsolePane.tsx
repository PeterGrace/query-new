'use client';

import { useEffect, useRef, useState } from 'react';
import { cn } from '@/lib/utils';
import { SegmentedTabs } from './SegmentedTabs';
import type { RuntimeState, LogLine } from '@/lib/webcontainer/runtime';

type Filter = LogLine['source'] | 'all';
const SOURCES: Array<{ id: Filter; label: string }> = [
  { id: 'all', label: 'All' },
  { id: 'dev', label: 'Dev server' },
  { id: 'install', label: 'Install' },
  { id: 'preview', label: 'App' },
  { id: 'system', label: 'System' },
];

/** npm/Vite output and errors forwarded from the preview. */
export function ConsolePane({ state }: { state: RuntimeState }) {
  const [filter, setFilter] = useState<Filter>('all');
  const endRef = useRef<HTMLDivElement>(null);
  const lines = filter === 'all' ? state.logs : state.logs.filter((l) => l.source === filter);

  useEffect(() => {
    endRef.current?.scrollIntoView({ block: 'end' });
  }, [lines.length]);

  return (
    <div className="flex h-full min-h-0 flex-col">
      <div className="border-b px-3 py-2">
        <SegmentedTabs value={filter} onChange={setFilter} items={SOURCES} />
      </div>
      <div className="min-h-0 flex-1 overflow-auto bg-muted/30 p-3 font-mono text-xs leading-relaxed">
        {lines.map((l) => (
          <div
            key={l.id}
            className={cn('whitespace-pre-wrap break-words', l.level === 'error' ? 'text-destructive' : l.source === 'system' ? 'text-muted-foreground' : 'text-foreground')}
          >
            <span className="mr-2 select-none text-muted-foreground/60">{new Date(l.at).toLocaleTimeString([], { hour12: false })}</span>
            {l.text}
          </div>
        ))}
        {lines.length === 0 && <p className="text-muted-foreground">No output yet.</p>}
        <div ref={endRef} />
      </div>
    </div>
  );
}
