'use client';

import { cn } from '@/lib/utils';
import type { RuntimeState } from '@/lib/webcontainer/runtime';

const LABEL: Record<RuntimeState['status'], string> = {
  idle: 'Idle',
  unsupported: 'Unsupported browser',
  booting: 'Booting',
  installing: 'Installing',
  starting: 'Starting',
  ready: 'Live',
  error: 'Stopped',
};

/** Sandbox status, using the same blue (working) / green (done) dot as the chat Activity button. */
export function StatusPill({ state, className }: { state: RuntimeState; className?: string }) {
  const { status } = state;
  const busy = status === 'booting' || status === 'installing' || status === 'starting';
  const failed = status === 'error' || status === 'unsupported';
  return (
    <span className={cn('inline-flex items-center gap-1.5 text-xs text-muted-foreground', failed && 'text-destructive', className)}>
      {busy ? (
        <span className="relative flex h-1.5 w-1.5">
          <span className="absolute inline-flex h-full w-full animate-ping rounded-full bg-blue-400 opacity-75" />
          <span className="relative inline-flex h-1.5 w-1.5 rounded-full bg-blue-500" />
        </span>
      ) : (
        <span
          className={cn(
            'h-1.5 w-1.5 rounded-full',
            status === 'ready' ? 'bg-green-500' : failed ? 'bg-destructive' : 'bg-muted-foreground/50',
          )}
        />
      )}
      {LABEL[status]}
    </span>
  );
}
