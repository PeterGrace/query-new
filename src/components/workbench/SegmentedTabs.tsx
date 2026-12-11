'use client';

import { cn } from '@/lib/utils';

/**
 * Pill tab switcher with the same look as `components/ui/tabs` TabsList
 * (muted track, raised active tab). Plain buttons rather than Radix Tabs
 * because the workbench keeps inactive panels mounted (the preview iframe).
 */
export function SegmentedTabs<T extends string>({
  value,
  onChange,
  items,
  className,
}: {
  value: T;
  onChange: (value: T) => void;
  items: Array<{ id: T; label: React.ReactNode; icon?: React.ComponentType<{ className?: string }>; badge?: number; title?: string }>;
  className?: string;
}) {
  return (
    <div className={cn('inline-flex h-8 max-w-full shrink-0 items-center overflow-x-auto overflow-y-hidden has-focus-visible:scroll-px-[3px] scrollbar-none rounded-lg bg-muted p-[3px] text-muted-foreground', className)}>
      {items.map((it) => (
        <button
          key={it.id}
          title={it.title}
          onClick={() => onChange(it.id)}
          // Chromium leaves a half-clipped segment where it is on keyboard focus; only fully hidden ones scroll.
          onFocus={(e) => e.currentTarget.scrollIntoView({ block: 'nearest', inline: 'nearest' })}
          className={cn(
            'inline-flex h-full shrink-0 items-center gap-1.5 rounded-md px-2.5 text-xs font-medium whitespace-nowrap transition-all focus-visible:ring-inset focus-visible:ring-offset-0',
            it.id === value ? 'bg-background text-foreground shadow-sm' : 'text-foreground/60 hover:text-foreground',
          )}
        >
          {it.icon && <it.icon className="h-3.5 w-3.5" />}
          {it.label}
          {it.badge !== undefined && <span className="tabular-nums text-muted-foreground">{it.badge}</span>}
        </button>
      ))}
    </div>
  );
}
