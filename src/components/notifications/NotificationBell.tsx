'use client';

import { useState, useEffect, useRef } from 'react';
import { Bell } from 'lucide-react';
import { Button } from '@/components/ui/button';
import { unreadBadge, useNotifications } from '@/hooks/useNotifications';
import { NotificationPanel } from './NotificationPanel';

/** The app header's bell. The history panel's menu row is NotificationsNavItem. */
export function NotificationBell() {
  const [open, setOpen] = useState(false);
  const { unreadCount, notifications, archived, load, loadArchived, markRead, clearAll } = useNotifications();
  const panelRef = useRef<HTMLDivElement>(null);

  // Close panel on outside click
  useEffect(() => {
    if (!open) return;
    function handleClick(e: MouseEvent) {
      if (panelRef.current && !panelRef.current.contains(e.target as Node)) {
        setOpen(false);
      }
    }
    document.addEventListener('pointerdown', handleClick);
    return () => document.removeEventListener('pointerdown', handleClick);
  }, [open]);

  function handleOpen() {
    setOpen((v) => !v);
    void load();
  }

  return (
    <div className="relative" ref={panelRef}>
      <Button
        variant="ghost"
        size="icon"
        className="relative"
        onClick={handleOpen}
        aria-label="Notifications"
      >
        <Bell className="w-5 h-5" />
        {unreadCount > 0 && (
          <span className="absolute top-1 right-1 min-w-[16px] h-4 flex items-center justify-center rounded-full bg-destructive text-destructive-foreground text-[10px] font-bold px-1">
            {unreadBadge(unreadCount)}
          </span>
        )}
      </Button>

      {open && (
        // The bell sits ~150px in from the right edge, so a right-anchored
        // 360px panel computes a negative left edge on a phone. Below sm it
        // pins to the viewport gutters instead of to the trigger.
        <div className="fixed inset-x-3 top-16 sm:absolute sm:inset-x-auto sm:right-0 sm:top-full sm:mt-1 sm:w-[360px] rounded-lg border bg-popover shadow-lg z-50 overflow-hidden flex flex-col max-h-[70dvh] sm:max-h-[520px]">
          <NotificationPanel
            notifications={notifications}
            unreadCount={unreadCount}
            archived={archived}
            onLoadArchived={() => void loadArchived()}
            onClearAll={() => void clearAll()}
            onMarkRead={markRead}
            onNavigate={() => setOpen(false)}
          />
        </div>
      )}
    </div>
  );
}
