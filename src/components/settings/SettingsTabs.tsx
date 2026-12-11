'use client';

import { useRef } from 'react';
import { useSearchParams } from 'next/navigation';
import { ChevronLeft, ChevronRight } from 'lucide-react';
import { cn } from '@/lib/utils';
import { Tabs, TabsList, TabsTrigger, TabsContent } from '@/components/ui/tabs';
import { settingsHref, type SettingsTabId } from '@/app/settings/tabs';

export interface SettingsGroup {
  id: SettingsTabId;
  label: string;
  icon: React.ReactNode;
  content: React.ReactNode;
}

export function SettingsTabs({ groups }: { groups: SettingsGroup[] }) {
  const tab = useSearchParams().get('tab');
  const active = groups.find((group) => group.id === tab)?.id ?? groups[0].id;

  // history.replaceState, not router.replace: Next syncs it into
  // useSearchParams without refetching this server-rendered page on every
  // tab click. Replace, not push, so Back leaves Settings instead of stepping
  // through tabs.
  function onValueChange(value: string) {
    window.history.replaceState(null, '', settingsHref(value as SettingsTabId));
  }

  // Scrolls the strip the tabs become when the panel is narrow.
  const stripRef = useRef<HTMLDivElement>(null);
  function scrollTabs(direction: -1 | 1) {
    const list = stripRef.current?.querySelector<HTMLElement>('[role="tablist"]');
    list?.scrollBy({ left: direction * list.clientWidth * 0.6, behavior: 'smooth' });
  }

  return (
    <Tabs
      value={active}
      onValueChange={onValueChange}
      orientation="vertical"
      className="flex-col @3xl:flex-row items-start gap-6 @3xl:gap-10"
    >
      {/* -ml-[11px] cancels the list's and the tabs' inset, so tab labels line up
          with the page title and the sections. Beside the panel the menu stays
          in view as it scrolls; narrower, it is a row that scrolls sideways,
          with a chevron at each edge that has tabs past it (TabsList's
          data-overflow, which also draws the fade). */}
      <div
        ref={stripRef}
        className="group/strip relative -ml-[11px] w-[calc(100%+11px)] @3xl:sticky @3xl:top-6 @3xl:w-44 @3xl:shrink-0"
      >
        <TabsList
          variant="line"
          className="w-full @max-3xl:group-data-[orientation=vertical]/tabs:flex-row @max-3xl:group-data-[orientation=vertical]/tabs:overflow-x-auto"
        >
          {groups.map((group) => (
            <TabsTrigger
              key={group.id}
              value={group.id}
              className="justify-start gap-2 @max-3xl:flex-none @max-3xl:group-data-[orientation=vertical]/tabs:w-auto"
            >
              {group.icon}
              {group.label}
            </TabsTrigger>
          ))}
        </TabsList>
        <StripArrow side="start" onClick={() => scrollTabs(-1)} />
        <StripArrow side="end" onClick={() => scrollTabs(1)} />
      </div>
      <div className="min-w-0 w-full flex-1">
        {groups.map((group) => (
          <TabsContent key={group.id} value={group.id} className="mt-0 divide-y">
            {group.content}
          </TabsContent>
        ))}
      </div>
    </Tabs>
  );
}

function StripArrow({ side, onClick }: { side: 'start' | 'end'; onClick: () => void }) {
  const start = side === 'start';
  return (
    // A pointer aid only: keyboard users reach every tab with the arrow keys,
    // which scroll it into view. Focusable, it would hide under its own focus
    // once the strip reaches that end and drop focus to <body>.
    <button
      type="button"
      tabIndex={-1}
      aria-hidden
      onMouseDown={(e) => e.preventDefault()}
      onClick={onClick}
      className={cn(
        'group/arrow absolute inset-y-0 hidden w-14 cursor-pointer items-center from-background from-55% to-transparent outline-none @3xl:hidden',
        start
          ? 'left-0 justify-start pl-[11px] bg-linear-to-r group-has-[[data-overflow=start]]/strip:flex group-has-[[data-overflow=both]]/strip:flex'
          : 'right-0 justify-end bg-linear-to-l group-has-[[data-overflow=end]]/strip:flex group-has-[[data-overflow=both]]/strip:flex',
      )}
    >
      <span className="flex size-7 items-center justify-center rounded-full bg-muted text-foreground transition-colors group-hover/arrow:bg-accent group-focus-visible/arrow:ring-[3px] group-focus-visible/arrow:ring-ring/50">
        {start ? <ChevronLeft className="size-4" /> : <ChevronRight className="size-4" />}
      </span>
    </button>
  );
}
