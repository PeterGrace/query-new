'use client';

import { Check, ChevronDown } from 'lucide-react';
import {
  DropdownMenu,
  DropdownMenuContent,
  DropdownMenuItem,
  DropdownMenuTrigger,
} from '@/components/ui/dropdown-menu';
import { cn } from '@/lib/utils';
import { useModelMode } from '@/hooks/useModelMode';

/**
 * Model selector for the chat composer. Renders nothing unless the user has more
 * than one model available (i.e. admins) — see `/api/models`.
 */
export function ModelPicker({ className }: { className?: string }) {
  const { model, setModel, available, defaultModel, optionFor } = useModelMode();

  if (available.length < 2) return null;

  return (
    <DropdownMenu>
      <DropdownMenuTrigger asChild>
        <button
          type="button"
          title="Model (⌘. to switch)"
          className={cn(
            'flex items-center gap-1 rounded-field px-1.5 py-0.5 text-[11px] transition-colors',
            model === defaultModel
              ? 'text-placeholder hover:text-muted-foreground'
              : 'bg-amber-400/15 text-amber-700 dark:text-amber-400 vibe:bg-[oklch(0.8_0.15_80)] vibe:text-[oklch(0.4_0.2_80)]',
            className,
          )}
        >
          {optionFor(model).label}
          <ChevronDown className="h-3 w-3" />
        </button>
      </DropdownMenuTrigger>
      <DropdownMenuContent align="end" className="w-64">
        {available.map((option) => (
          <DropdownMenuItem
            key={option}
            onSelect={() => setModel(option)}
            className="flex items-start gap-2"
          >
            <Check
              className={cn(
                'mt-0.5 h-3.5 w-3.5 shrink-0',
                option === model ? 'opacity-100' : 'opacity-0',
              )}
            />
            <span className="flex flex-col gap-0.5">
              <span className="text-sm">{optionFor(option).label}</span>
              <span className="text-xs text-muted-foreground">
                {optionFor(option).description}
              </span>
            </span>
          </DropdownMenuItem>
        ))}
      </DropdownMenuContent>
    </DropdownMenu>
  );
}
