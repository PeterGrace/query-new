'use client';

import { CalendarRange } from 'lucide-react';
import { Button } from '@/components/ui/button';
import {
  DropdownMenu,
  DropdownMenuContent,
  DropdownMenuItem,
  DropdownMenuLabel,
  DropdownMenuSeparator,
  DropdownMenuTrigger,
} from '@/components/ui/dropdown-menu';
import {
  RANGE_PRESETS,
  findPreset,
  resolvePreset,
  type ResolvedRange,
} from '@/lib/dashboards/time-range';

interface TimeRangePickerProps {
  range: ResolvedRange;
  disabled?: boolean;
  onChange: (range: ResolvedRange) => void;
}

/** Dashboard-wide window. Charts bucket inside it; they don't widen it. */
export function TimeRangePicker({ range, disabled = false, onChange }: TimeRangePickerProps) {
  const activePreset = findPreset(range.preset);
  const buttonLabel = activePreset?.label ?? `${range.start} → ${range.end}`;

  const setCustomBound = (bound: 'start' | 'end', value: string) => {
    if (!value) return;
    const next: ResolvedRange = { ...range, preset: 'custom', [bound]: value };
    // Keep the range non-inverted; dragging one bound past the other would
    // otherwise produce an empty window with no visible explanation.
    if (next.start > next.end) return;
    onChange(next);
  };

  return (
    <DropdownMenu>
      <DropdownMenuTrigger asChild>
        <Button variant="outline" size="sm" className="h-7 gap-1.5 text-xs" disabled={disabled}>
          <CalendarRange className="h-3.5 w-3.5" />
          {buttonLabel}
        </Button>
      </DropdownMenuTrigger>
      <DropdownMenuContent align="start" className="w-56">
        <DropdownMenuLabel className="text-xs">Time range</DropdownMenuLabel>
        {RANGE_PRESETS.map((preset) => (
          <DropdownMenuItem
            key={preset.key}
            className={`text-xs ${preset.key === activePreset?.key ? 'font-medium' : ''}`}
            onSelect={() => onChange(resolvePreset(preset.key))}
          >
            {preset.label}
          </DropdownMenuItem>
        ))}
        <DropdownMenuSeparator />
        <DropdownMenuLabel className="text-xs">Custom</DropdownMenuLabel>
        <div className="flex flex-col gap-1.5 px-2 pb-2">
          <label className="flex items-center justify-between gap-2 text-xs text-muted-foreground">
            From
            <input
              type="date"
              className="rounded-md border bg-background px-2 py-1 text-xs"
              value={range.start}
              max={range.end}
              onChange={(e) => setCustomBound('start', e.target.value)}
              onClick={(e) => e.stopPropagation()}
            />
          </label>
          <label className="flex items-center justify-between gap-2 text-xs text-muted-foreground">
            To
            <input
              type="date"
              className="rounded-md border bg-background px-2 py-1 text-xs"
              value={range.end}
              min={range.start}
              onChange={(e) => setCustomBound('end', e.target.value)}
              onClick={(e) => e.stopPropagation()}
            />
          </label>
        </div>
      </DropdownMenuContent>
    </DropdownMenu>
  );
}
