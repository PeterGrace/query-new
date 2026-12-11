'use client';

import { useState } from 'react';
import { Bell } from 'lucide-react';
import { Popover, PopoverContent, PopoverTrigger } from '@/components/ui/popover';
import { SidebarNavButton } from '@/components/layout/SidebarNavItem';
import { useIsMobile } from '@/hooks/useIsMobile';
import { unreadBadge, useNotifications } from '@/hooks/useNotifications';
import { cn } from '@/lib/utils';
import { NotificationPanel } from './NotificationPanel';

/**
 * Notifications as a row of the history panel's menu (icon only in the
 * collapsed rail). The panel opens beside the sidebar in a portal, since the
 * sidebar clips its overflow. `onNavigate` runs after a notification's link is
 * followed (the mobile overlay closes on it).
 */
export function NotificationsNavItem({ collapsed = false, onNavigate }: { collapsed?: boolean; onNavigate?: () => void }) {
  const [open, setOpen] = useState(false);
  const { unreadCount, notifications, archived, load, loadArchived, markRead, clearAll } = useNotifications();
  // On a phone the sidebar overlay leaves no room beside it: open below the row instead.
  const isMobile = useIsMobile();

  return (
    <Popover
      open={open}
      onOpenChange={(next) => {
        setOpen(next);
        if (next) void load();
      }}
    >
      <PopoverTrigger asChild>
        <SidebarNavButton
          icon={<Bell aria-hidden />}
          label="Notifications"
          collapsed={collapsed}
          aria-label={unreadCount > 0 ? `Notifications, ${unreadCount} unread` : 'Notifications'}
        >
          {unreadCount > 0 &&
            (collapsed ? (
              <span aria-hidden className="absolute right-1.5 top-1.5 size-2 rounded-full bg-destructive" />
            ) : (
              <span aria-hidden className="ml-auto min-w-[18px] rounded-full bg-destructive px-1.5 text-center text-[10px] font-bold leading-[18px] text-destructive-foreground">
                {unreadBadge(unreadCount)}
              </span>
            ))}
        </SidebarNavButton>
      </PopoverTrigger>
      <PopoverContent
        side={isMobile ? 'bottom' : 'right'}
        align="start"
        // Beside the sidebar, clears its border: the trigger row sits inset from it.
        sideOffset={isMobile ? 4 : 16}
        // Radix would focus the first button, "Clear all": one more Enter would clear the inbox.
        onOpenAutoFocus={(e) => {
          e.preventDefault();
          (e.currentTarget as HTMLElement).querySelector<HTMLElement>('[role="tab"][data-state="active"]')?.focus();
        }}
        // Below the row on a phone, as wide as the row, so it stays on the sidebar overlay.
        className={cn(
          'flex flex-col overflow-hidden p-0 max-h-[min(520px,var(--radix-popover-content-available-height))]',
          isMobile ? 'w-(--radix-popover-trigger-width)' : 'w-[360px]',
        )}
      >
        <NotificationPanel
          notifications={notifications}
          unreadCount={unreadCount}
          archived={archived}
          onLoadArchived={() => void loadArchived()}
          onClearAll={() => void clearAll()}
          onMarkRead={markRead}
          onNavigate={() => {
            setOpen(false);
            onNavigate?.();
          }}
        />
      </PopoverContent>
    </Popover>
  );
}
