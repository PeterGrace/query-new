'use client';

import { useState } from 'react';
import { useRouter } from 'next/navigation';
import * as TabsPrimitive from '@radix-ui/react-tabs';
import { formatDistanceToNow } from 'date-fns';
import { ArrowLeft, Bell, Settings } from 'lucide-react';
import { Button } from '@/components/ui/button';
import { Switch } from '@/components/ui/switch';
import { unreadBadge, type AppNotification } from '@/hooks/useNotifications';
import { useNotificationSettings } from '@/hooks/useNotificationSettings';
import { isAppPath } from '@/lib/notifications/link';
import { cn } from '@/lib/utils';

type View = 'inbox' | 'archived' | 'settings';

const PANEL = 'flex flex-1 min-h-0 flex-col rounded-b-lg outline-none focus-visible:ring-[3px] focus-visible:ring-inset focus-visible:ring-ring/50';

interface Props {
  notifications: AppNotification[];
  /** The server's unread count, as the sidebar badge shows it (the list holds at most 20). */
  unreadCount: number;
  /** The Archived tab's list; null while it hasn't loaded. */
  archived: AppNotification[] | null;
  onLoadArchived: () => void;
  onClearAll: () => void;
  onMarkRead: (id: string) => void;
  /** Called after a notification with a link navigated, e.g. to close the panel. */
  onNavigate?: () => void;
}

/**
 * The notifications popover's body, for the header bell and the history
 * panel's menu row: an Inbox (with "Clear all", which archives it), the
 * Archived tab, and the settings view behind the gear.
 */
export function NotificationPanel({ notifications, unreadCount, archived, onLoadArchived, onClearAll, onMarkRead, onNavigate }: Props) {
  const [view, setView] = useState<View>('inbox');

  function openArchived() {
    setView('archived');
    onLoadArchived();
  }

  return (
    // min-h-0 lets the popover's max-height bound this column, so the list below scrolls.
    <div className="flex flex-col flex-1 min-h-0 text-sm">
      <div className="flex items-center gap-2 px-4 pt-3.5 pb-2.5">
        <span className="flex-1 text-[15px] font-semibold">Notifications</span>
        {view === 'settings' ? (
          <Button variant="ghost" size="xs" className="text-muted-foreground" onClick={() => setView('inbox')}>
            <ArrowLeft aria-hidden />
            Back
          </Button>
        ) : (
          <>
            {view === 'inbox' && notifications.length > 0 && (
              <Button variant="ghost" size="xs" className="text-muted-foreground" onClick={onClearAll}>
                Clear all
              </Button>
            )}
            <Button
              variant="ghost"
              size="icon-xs"
              className="text-muted-foreground"
              aria-label="Notification settings"
              title="Notification settings"
              onClick={() => setView('settings')}
            >
              <Settings />
            </Button>
          </>
        )}
      </div>

      {view === 'settings' ? (
        <NotificationSettingsView />
      ) : (
        // Radix tabs: arrow keys move between them, and each tab is wired to its panel.
        <TabsPrimitive.Root
          value={view}
          onValueChange={(next) => (next === 'archived' ? openArchived() : setView('inbox'))}
          className="flex flex-1 min-h-0 flex-col"
        >
          <TabsPrimitive.List aria-label="Notifications" className="flex gap-1 border-b px-3 pb-2">
            <PanelTab value="inbox">
              Inbox
              {unreadCount > 0 && (
                <span className="min-w-[18px] rounded-full bg-primary px-[5px] text-center text-[11px] leading-4 text-primary-foreground">
                  {unreadBadge(unreadCount)}
                </span>
              )}
            </PanelTab>
            <PanelTab value="archived">Archived</PanelTab>
          </TabsPrimitive.List>
          {/* Radix makes each panel a Tab stop: an inset ring shows it (the popover clips an outer one). */}
          <TabsPrimitive.Content value="inbox" className={PANEL}>
            <NotificationList items={notifications} empty="No notifications" onMarkRead={onMarkRead} onNavigate={onNavigate} />
          </TabsPrimitive.Content>
          <TabsPrimitive.Content value="archived" className={PANEL}>
            {archived === null ? (
              <p className="py-8 text-center text-muted-foreground">Loading…</p>
            ) : (
              <NotificationList items={archived} empty="No archived notifications" onMarkRead={onMarkRead} onNavigate={onNavigate} />
            )}
          </TabsPrimitive.Content>
        </TabsPrimitive.Root>
      )}
    </div>
  );
}

function PanelTab({ value, children }: { value: 'inbox' | 'archived'; children: React.ReactNode }) {
  return (
    <TabsPrimitive.Trigger
      value={value}
      className="inline-flex items-center gap-1.5 rounded-lg px-2.5 py-[5px] text-[13px] text-muted-foreground transition-colors outline-none hover:bg-accent focus-visible:ring-[3px] focus-visible:ring-ring/50 data-[state=active]:bg-accent data-[state=active]:font-medium data-[state=active]:text-foreground"
    >
      {children}
    </TabsPrimitive.Trigger>
  );
}

function NotificationList({
  items,
  empty,
  onMarkRead,
  onNavigate,
}: {
  items: AppNotification[];
  empty: string;
  onMarkRead: (id: string) => void;
  onNavigate?: () => void;
}) {
  const router = useRouter();

  if (items.length === 0) {
    return (
      <div className="flex flex-col items-center justify-center gap-2 px-4 py-8 text-muted-foreground">
        <Bell className="size-8 opacity-30" />
        <p>{empty}</p>
      </div>
    );
  }

  return (
    <div className="flex-1 min-h-0 overflow-y-auto px-1.5 pt-1 pb-2">
      {items.map((n) => (
        <button
          key={n.id}
          type="button"
          className="flex w-full gap-2.5 rounded-[10px] p-2.5 text-left transition-colors hover:bg-accent"
          onClick={() => {
            if (!n.isRead) onMarkRead(n.id);
            if (isAppPath(n.link)) {
              router.push(n.link);
              onNavigate?.();
            }
          }}
        >
          <span aria-hidden className={cn('mt-[7px] size-[7px] shrink-0 rounded-full', !n.isRead && 'bg-primary')} />
          <div className="min-w-0 flex-1">
            <p className={cn('break-words text-[13.5px] leading-[19px]', n.isRead ? 'text-muted-foreground' : 'font-medium text-foreground')}>
              {n.title}
            </p>
            <p className="mt-0.5 line-clamp-4 break-words text-xs leading-[17px] text-muted-foreground">{n.body}</p>
            {n.createdAt && (
              <p className="mt-0.5 text-xs leading-[17px] text-muted-foreground/70">
                {formatDistanceToNow(new Date(n.createdAt), { addSuffix: true })}
              </p>
            )}
          </div>
        </button>
      ))}
    </div>
  );
}

function NotificationSettingsView() {
  const { settings, failed, saving, setEmailNotifications, setSlackThreadNotifications } = useNotificationSettings();

  return (
    <div className="min-h-0 overflow-y-auto border-t px-4 pt-1 pb-3.5">
      <p className="mt-3 mb-1 text-[11px] font-medium uppercase tracking-wider text-muted-foreground">Delivery</p>
      <label className="flex cursor-pointer items-center justify-between gap-3 py-2 has-disabled:cursor-not-allowed">
        <span className="min-w-0">
          <span className="block">Email notifications</span>
          <span className="block text-xs text-muted-foreground">
            {failed
              ? "Couldn't load your settings. Close and reopen the panel to try again."
              : settings && !settings.emailAvailable
                ? "Email isn't set up for your organization yet."
                : 'Also get each new notification by email, in every organization you belong to.'}
          </span>
        </span>
        <Switch
          aria-label="Email notifications"
          checked={settings?.emailNotifications ?? false}
          disabled={!settings || saving || (!settings.emailAvailable && !settings.emailNotifications)}
          onCheckedChange={(on) => void setEmailNotifications(on)}
        />
      </label>
      <label className="flex cursor-pointer items-center justify-between gap-3 py-2 has-disabled:cursor-not-allowed">
        <span className="min-w-0">
          <span className="block">Slack thread replies</span>
          <span className="block text-xs text-muted-foreground">
            {settings && !settings.slackAvailable
              ? "Slack isn't set up for your organization yet."
              : 'Get a Slack DM when someone comments in a thread you are part of.'}
          </span>
        </span>
        <Switch
          aria-label="Slack thread replies"
          checked={settings?.slackThreadNotifications ?? false}
          disabled={!settings || saving || (!settings.slackAvailable && !settings.slackThreadNotifications)}
          onCheckedChange={(on) => void setSlackThreadNotifications(on)}
        />
      </label>
    </div>
  );
}
