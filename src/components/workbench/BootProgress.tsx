'use client';

import { useEffect, useState } from 'react';
import { Check, Loader2, AlertTriangle, MonitorX } from 'lucide-react';
import { Button } from '@/components/ui/button';
import { cn } from '@/lib/utils';
import type { RuntimeState, RuntimeStatus } from '@/lib/webcontainer/runtime';

const PHASES: Array<{ status: RuntimeStatus; label: string; detail: string }> = [
  { status: 'booting', label: 'Booting sandbox', detail: 'Starting Node.js in your browser' },
  { status: 'installing', label: 'Installing packages', detail: 'React, Recharts, Tailwind, Vite' },
  { status: 'starting', label: 'Starting dev server', detail: 'Vite with hot reload' },
  { status: 'ready', label: 'Live', detail: 'Your app is running' },
];

const ORDER: RuntimeStatus[] = ['idle', 'booting', 'installing', 'starting', 'ready'];

/** Overlay shown over the preview until Vite is serving. */
export function BootProgress({ state, onRetry }: { state: RuntimeState; onRetry?: () => void }) {
  const [now, setNow] = useState(() => Date.now());
  useEffect(() => {
    const t = setInterval(() => setNow(Date.now()), 250);
    return () => clearInterval(t);
  }, []);

  if (state.status === 'unsupported') {
    return (
      <Shell>
        <MonitorX className="h-8 w-8 text-muted-foreground" />
        <p className="font-medium">Live apps need Chrome, Edge, Brave or Firefox</p>
        <p className="max-w-sm text-sm text-muted-foreground">{state.error}</p>
      </Shell>
    );
  }

  if (state.status === 'error') {
    return (
      <Shell>
        <AlertTriangle className="h-8 w-8 text-destructive" />
        <p className="font-medium">The sandbox stopped</p>
        <p className="max-w-md break-words font-mono text-xs text-muted-foreground">{state.error}</p>
        {onRetry && (
          <Button variant="outline" size="sm" onClick={onRetry} className="mt-2">
            Restart dev server
          </Button>
        )}
      </Shell>
    );
  }

  const current = ORDER.indexOf(state.status);
  const lastLog = [...state.logs].reverse().find((l) => l.source !== 'system')?.text;

  return (
    <Shell>
      <ol className="w-72 space-y-3 text-left">
        {PHASES.map((p) => {
          const idx = ORDER.indexOf(p.status);
          const done = current > idx;
          const active = current === idx;
          const started = state.phaseStartedAt[p.status];
          const elapsed = active && started ? ((now - started) / 1000).toFixed(1) + 's' : null;
          return (
            <li key={p.status} className={cn('flex items-start gap-3', !done && !active && 'opacity-40')}>
              <span className="mt-0.5 flex h-4 w-4 shrink-0 items-center justify-center text-muted-foreground">
                {done ? <Check className="h-4 w-4 text-foreground" /> : active ? <Loader2 className="h-4 w-4 animate-spin" /> : <span className="h-1.5 w-1.5 rounded-full bg-muted-foreground/50" />}
              </span>
              <div className="min-w-0 flex-1">
                <p className="flex items-center justify-between text-sm font-medium">
                  {p.label}
                  {elapsed && <span className="font-mono text-xs font-normal text-muted-foreground tabular-nums">{elapsed}</span>}
                </p>
                <p className="text-xs text-muted-foreground">{p.detail}</p>
              </div>
            </li>
          );
        })}
      </ol>
      {lastLog && <p className="mt-2 max-w-xs truncate font-mono text-xs text-muted-foreground">{lastLog}</p>}
    </Shell>
  );
}

function Shell({ children }: { children: React.ReactNode }) {
  return <div className="absolute inset-0 z-10 flex flex-col items-center justify-center gap-3 bg-background p-6 text-center">{children}</div>;
}
