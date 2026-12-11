'use client';

import type { ReactNode } from 'react';
import { ChevronDown, type LucideIcon } from 'lucide-react';
import { Popover, PopoverContent, PopoverTrigger } from '@/components/ui/popover';
import { Tooltip, TooltipContent, TooltipTrigger } from '@/components/ui/tooltip';
import { cn } from '@/lib/utils';

/**
 * A collapsible section of the history panel (Pinned, All), with a divider
 * above it. Its name sits on the menu's icon column; a caret to its right
 * shows on hover or focus, and stays while collapsed so the state shows at
 * rest. In the collapsed panel's rail the section is its icon, which opens
 * its list in a popover beside the rail (`railContent`).
 *
 * `fill` lets the section take the panel's remaining height, its header
 * fixed and only its list scrolling.
 */
export function SidebarSection({
  id,
  icon: Icon,
  label,
  expanded,
  onToggle,
  action,
  rail = false,
  railOpen = false,
  onRailOpenChange,
  railContent,
  fill = false,
  className,
  listClassName,
  children,
}: {
  id: string;
  icon: LucideIcon;
  label: string;
  expanded: boolean;
  onToggle: () => void;
  /** Beside the header, e.g. a filter. Not in the rail. */
  action?: ReactNode;
  /** The panel is collapsed to its icon rail. */
  rail?: boolean;
  railOpen?: boolean;
  onRailOpenChange?: (open: boolean) => void;
  /** The list as the rail's popover shows it. */
  railContent?: ReactNode;
  fill?: boolean;
  className?: string;
  listClassName?: string;
  children: ReactNode;
}) {
  const headerId = `${id}-header`;
  const listId = `${id}-list`;

  if (rail) {
    return (
      <section aria-labelledby={headerId} className={cn('shrink-0 border-t px-2 py-1.5', className)}>
        <Popover open={railOpen} onOpenChange={onRailOpenChange}>
          <Tooltip>
            <TooltipTrigger asChild>
              <PopoverTrigger asChild>
                <button
                  type="button"
                  id={headerId}
                  aria-label={label}
                  className="flex h-10 w-10 items-center justify-center rounded-lg text-sidebar-foreground outline-none transition-colors hover:bg-sidebar-accent focus-visible:ring-2 focus-visible:ring-sidebar-ring data-[state=open]:bg-sidebar-accent md:h-9"
                >
                  <Icon aria-hidden className="size-4" />
                </button>
              </PopoverTrigger>
            </TooltipTrigger>
            {!railOpen && (
              <TooltipContent side="right" sideOffset={8}>
                {label}
              </TooltipContent>
            )}
          </Tooltip>
          <PopoverContent side="right" align="start" sideOffset={12} className="w-72 p-0">
            <p className="border-b px-3 py-2 text-xs font-medium text-muted-foreground">{label}</p>
            <div className="scrollbar-none max-h-[min(28rem,70dvh)] overflow-y-auto overscroll-contain p-1">{railContent}</div>
          </PopoverContent>
        </Popover>
      </section>
    );
  }

  return (
    <section aria-labelledby={headerId} className={cn('border-t pt-2', fill ? 'flex min-h-0 flex-1 flex-col' : 'shrink-0', className)}>
      <div className="flex min-h-9 shrink-0 items-center justify-between gap-2 px-2 md:min-h-8">
        <button
          type="button"
          id={headerId}
          onClick={onToggle}
          aria-expanded={expanded}
          aria-controls={listId}
          className="group/section flex h-9 items-center gap-1.5 rounded-md px-3 text-sm font-medium text-sidebar-foreground outline-none focus-visible:ring-2 focus-visible:ring-sidebar-ring md:h-8"
        >
          {label}
          <ChevronDown
            aria-hidden
            className={cn(
              'size-3.5 shrink-0 text-muted-foreground transition-[opacity,transform] group-hover/section:opacity-100 group-focus-visible/section:opacity-100',
              expanded ? 'opacity-0' : '-rotate-90 opacity-100',
            )}
          />
        </button>
        {action}
      </div>
      <div id={listId} hidden={!expanded} className={cn(fill && 'scrollbar-none min-h-0 flex-1 overflow-y-auto overscroll-contain', listClassName)}>
        {children}
      </div>
    </section>
  );
}
