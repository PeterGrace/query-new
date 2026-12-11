'use client';

import { useMemo, useState } from 'react';
import { Check, ListFilter, Tag, X } from 'lucide-react';
import { Popover, PopoverContent, PopoverTrigger } from '@/components/ui/popover';
import { Button } from '@/components/ui/button';
import { Input } from '@/components/ui/input';
import { useLabelCatalog } from '@/hooks/useLabelCatalog';
import { LabelChip } from './LabelChip';
import { LabelColorDot } from './LabelColorPicker';
import { cn } from '@/lib/utils';
import { TabsToolbarLabel, tabsToolbarIconButtonClassName } from '@/components/layout/TabsToolbar';

interface LabelFilterProps {
  /** Currently selected label ids. */
  value: string[];
  onChange: (labelIds: string[]) => void;
  /** Limit the catalog to labels actually in use by this surface. */
  usage?: 'session' | 'dashboard' | 'paper';
  /** A bare filter glyph for a section header, without the chips beside it. */
  compact?: boolean;
  className?: string;
}

/**
 * Multi-select label filter that sits next to a search input. Selecting more
 * than one label narrows the results (AND), matching the server's semantics.
 */
export function LabelFilter({ value, onChange, usage, compact = false, className }: LabelFilterProps) {
  const [open, setOpen] = useState(false);
  const [query, setQuery] = useState('');
  const { labels: catalog, loading } = useLabelCatalog({ enabled: open || value.length > 0 });

  const selected = useMemo(
    () => catalog.filter((l) => value.includes(l.id)),
    [catalog, value],
  );

  const options = useMemo(() => {
    const q = query.trim().toLowerCase();
    return catalog
      // Hide labels nothing on this surface uses — an empty filter result is
      // never useful. Selected labels always stay visible so they can be undone.
      .filter((l) => {
        if (value.includes(l.id)) return true;
        if (usage === 'session') return l.session_count > 0;
        if (usage === 'dashboard') return l.dashboard_count > 0;
        if (usage === 'paper') return l.paper_count > 0;
        return true;
      })
      .filter((l) => !q || l.name.toLowerCase().includes(q) || (l.description ?? '').toLowerCase().includes(q));
  }, [catalog, query, usage, value]);

  const toggle = (labelId: string) => {
    onChange(
      value.includes(labelId) ? value.filter((id) => id !== labelId) : [...value, labelId],
    );
  };

  return (
    <div className={cn('flex flex-wrap items-center gap-1.5', className)}>
      <Popover open={open} onOpenChange={setOpen}>
        <PopoverTrigger asChild>
          {compact ? (
            <Button
              variant="ghost"
              size="icon-sm"
              aria-label={value.length > 0 ? `Filter by label, ${value.length} selected` : 'Filter by label'}
              title="Filter by label"
              className="relative size-9 rounded-lg text-muted-foreground hover:text-foreground md:size-7"
            >
              <ListFilter className="size-4" />
              {value.length > 0 && (
                <span aria-hidden className="absolute right-1 top-1 size-1.5 rounded-full bg-primary" />
              )}
            </Button>
          ) : (
          <Button
            variant="outline"
            size="field"
            className={cn(tabsToolbarIconButtonClassName, value.length > 0 && 'border-foreground/30')}
          >
            <Tag className="h-3.5 w-3.5" />
            <TabsToolbarLabel>Labels</TabsToolbarLabel>
            {value.length > 0 && (
              <span className="rounded-full bg-foreground px-1.5 text-[10px] text-background">
                {value.length}
              </span>
            )}
          </Button>
          )}
        </PopoverTrigger>

        {/* Compact, it sits in the history panel: open beside it, not over the list. */}
        <PopoverContent side={compact ? 'right' : undefined} align="start" sideOffset={compact ? 8 : undefined} className="w-64 p-0">
          <div className="border-b p-2">
            <Input
              autoFocus
              value={query}
              onChange={(e) => setQuery(e.target.value)}
              placeholder="Filter labels..."
              className="h-8 text-sm"
            />
          </div>

          <div className="max-h-64 overflow-y-auto py-1">
            {loading && (
              <p className="px-3 py-4 text-center text-xs text-muted-foreground">Loading...</p>
            )}
            {!loading && options.length === 0 && (
              <p className="px-3 py-4 text-center text-xs text-muted-foreground">
                No labels in use here yet.
              </p>
            )}
            {options.map((label) => {
              const count = usage === 'session' ? label.session_count : usage === 'paper' ? label.paper_count : label.dashboard_count;
              return (
                <button
                  key={label.id}
                  type="button"
                  onClick={() => toggle(label.id)}
                  className="flex w-full items-start gap-2 px-2 py-1.5 text-left hover:bg-accent"
                >
                  <span className="mt-0.5 flex h-4 w-4 shrink-0 items-center justify-center">
                    {value.includes(label.id) ? (
                      <Check className="h-3.5 w-3.5" />
                    ) : (
                      <LabelColorDot color={label.color} />
                    )}
                  </span>
                  <span className="min-w-0 flex-1">
                    <span className="block truncate text-sm">{label.name}</span>
                    {label.description && (
                      <span className="block truncate text-xs text-muted-foreground">
                        {label.description}
                      </span>
                    )}
                  </span>
                  {usage && (
                    <span className="mt-0.5 shrink-0 text-[10px] text-muted-foreground">
                      {count}
                    </span>
                  )}
                </button>
              );
            })}
          </div>

          {value.length > 0 && (
            <div className="border-t p-2">
              <Button
                variant="ghost"
                size="sm"
                className="h-7 w-full text-xs"
                onClick={() => onChange([])}
              >
                <X className="h-3 w-3" />
                Clear {value.length} filter{value.length === 1 ? '' : 's'}
              </Button>
            </div>
          )}
        </PopoverContent>
      </Popover>

      {/* In a narrow toolbar row the button's count stands in for the chips. */}
      {!compact && selected.map((label) => (
        <LabelChip key={label.id} label={label} active onRemove={toggle} className="@max-4xl/toolbar:hidden" />
      ))}
    </div>
  );
}
