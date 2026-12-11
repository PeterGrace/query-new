'use client';

import { Check, Loader2, X } from 'lucide-react';
import { Skeleton } from '@/components/ui/skeleton';
import { cn } from '@/lib/utils';
import { PHASE_TITLE, type BuildActivity } from '@/lib/workflow-app/build-activity';
import type { RuntimeState } from '@/lib/webcontainer/runtime';
import { CodeTyper, ComposingCode } from './CodeTyper';
import { StatusPill } from './StatusPill';

/**
 * What the preview shows while the builder works.
 *
 * - First build (no app yet): the whole preview becomes a wireframe of the
 *   app-to-be with a progress card — steps, and the code being typed as each
 *   file is written. Once files land it gives way to the real app rendering.
 * - Editing an existing app: the live app stays visible and interactive; a
 *   floating card shows progress and the code being written.
 */
export function BuildOverlay({ build, hasApp, runtime }: { build: BuildActivity; hasApp: boolean; runtime: RuntimeState }) {
  if (!build.active) return null;

  const card = <ProgressCard build={build} compact={hasApp} />;

  if (hasApp) {
    return <div className="pointer-events-none absolute bottom-4 right-4 z-20 w-[30rem] max-w-[calc(100%-2rem)] animate-in fade-in slide-in-from-bottom-2">{card}</div>;
  }

  return (
    <div className="absolute inset-0 z-20 overflow-hidden bg-background">
      <Wireframe phase={build.phase} />
      <div className="absolute inset-0 flex items-center justify-center bg-background/40 p-4">
        <div className="w-full max-w-md animate-in fade-in zoom-in-95">{card}</div>
      </div>
      <div className="absolute bottom-3 left-3">
        <StatusPill state={runtime} className="rounded-md bg-background/90 px-2 py-1" />
      </div>
    </div>
  );
}

function ProgressCard({ build, compact }: { build: BuildActivity; compact: boolean }) {
  const steps = compact ? build.steps.slice(-3) : build.steps;
  return (
    <div className="rounded-xl border bg-card p-4 text-card-foreground shadow-sm">
      <div className="flex items-center gap-2">
        <Loader2 className="h-4 w-4 animate-spin text-muted-foreground" />
        <p className="text-sm font-semibold">{PHASE_TITLE[build.phase]}</p>
      </div>
      {steps.length > 0 && (
        <ol className="mt-3 space-y-1.5">
          {steps.map((s) => (
            <li key={s.id} className={cn('flex items-center gap-2 text-xs', s.status === 'running' ? 'text-foreground' : 'text-muted-foreground')}>
              <span className="flex h-3.5 w-3.5 shrink-0 items-center justify-center">
                {s.status === 'running' ? (
                  <span className="relative flex h-1.5 w-1.5">
                    <span className="absolute inline-flex h-full w-full animate-ping rounded-full bg-blue-400 opacity-75" />
                    <span className="relative inline-flex h-1.5 w-1.5 rounded-full bg-blue-500" />
                  </span>
                ) : s.status === 'error' ? (
                  <X className="h-3.5 w-3.5 text-destructive" />
                ) : (
                  <Check className="h-3.5 w-3.5" />
                )}
              </span>
              <span className="truncate">{s.label}</span>
            </li>
          ))}
        </ol>
      )}
      {(build.phase === 'writing' || build.phase === 'rendering') &&
        (build.writing && build.writing.length > 0 ? (
          // Keeps typing through "Rendering" — the page holds that phase until it finishes.
          <CodeTyper key={build.writeSeq} files={build.writing} lines={compact ? 14 : 16} className="mt-3" />
        ) : build.phase === 'writing' ? (
          <ComposingCode lines={compact ? 10 : 12} className="mt-3" />
        ) : null)}
    </div>
  );
}

/**
 * Skeleton of a typical query.new app (header, KPI row, chart + list, table).
 * Blocks fill in progressively by phase so the page visibly "assembles".
 */
function Wireframe({ phase }: { phase: BuildActivity['phase'] }) {
  const stage = { planning: 1, exploring: 2, wiring: 3, writing: 4, rendering: 5 }[phase];
  const show = (n: number) => cn('transition-opacity duration-700', stage >= n ? 'opacity-100' : 'opacity-25');
  return (
    <div aria-hidden className="mx-auto max-w-5xl space-y-6 p-6">
      <div className={cn('flex items-center gap-3 border-b pb-4', show(1))}>
        <Skeleton className="h-9 w-9 rounded-lg" />
        <div className="space-y-1.5">
          <Skeleton className="h-4 w-40" />
          <Skeleton className="h-3 w-56" />
        </div>
        <Skeleton className="ml-auto h-8 w-32 rounded-lg" />
      </div>
      <div className={cn('grid grid-cols-2 gap-4 lg:grid-cols-4', show(2))}>
        {[0, 1, 2, 3].map((i) => (
          <div key={i} className="space-y-3 rounded-xl border p-4">
            <Skeleton className="h-3 w-20" />
            <Skeleton className="h-7 w-24" />
            <Skeleton className="h-3 w-28" />
          </div>
        ))}
      </div>
      <div className={cn('grid grid-cols-1 gap-4 md:grid-cols-3', show(3))}>
        <div className="space-y-3 rounded-xl border p-5 md:col-span-2">
          <Skeleton className="h-4 w-32" />
          <Skeleton className="h-52 w-full" />
        </div>
        <div className="space-y-4 rounded-xl border p-5">
          <Skeleton className="h-4 w-28" />
          {[0, 1, 2, 3, 4].map((i) => (
            <div key={i} className="space-y-1.5">
              <Skeleton className="h-3 w-full" />
              <Skeleton className="h-1.5" style={{ width: `${90 - i * 15}%` }} />
            </div>
          ))}
        </div>
      </div>
      <div className={cn('space-y-3 rounded-xl border p-5', show(4))}>
        <Skeleton className="h-4 w-36" />
        {[0, 1, 2, 3].map((i) => (
          <Skeleton key={i} className="h-8 w-full" />
        ))}
      </div>
    </div>
  );
}
