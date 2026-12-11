'use client';

import { useCallback, useEffect, useRef, useState } from 'react';

export interface AppNotification {
  id: string;
  type: string;
  title: string;
  body: string;
  isRead: boolean;
  createdAt: string | null;
  scheduledQueryId: string | null;
  link: string | null;
}

/**
 * The user's notifications, for whichever trigger shows them (the header's
 * bell, the history panel's menu row): the live unread count over SSE, and the
 * list itself, fetched when it is opened.
 */
export function useNotifications() {
  const [unreadCount, setUnreadCount] = useState(0);
  const [notifications, setNotifications] = useState<AppNotification[]>([]);
  // What "Clear all" moved out of the inbox; null until the Archived tab is first opened.
  const [archived, setArchived] = useState<AppNotification[] | null>(null);
  // Bumped on every count the stream sends, which it does per notification:
  // an equal count can still mean a different list (one read, another new).
  const streamVersion = useRef(0);
  // The stream version the list was last fetched at; null until a fetch succeeds.
  const loadedVersion = useRef<number | null>(null);

  useEffect(() => {
    const es = new EventSource('/api/notifications/stream');
    es.onmessage = (e) => {
      try {
        const data = JSON.parse(e.data);
        if (data.type === 'unread_count') {
          streamVersion.current += 1;
          setUnreadCount(data.count);
        }
      } catch {
        // ignore parse errors
      }
    };
    return () => es.close();
  }, []);

  /**
   * Fetches the list, unless the last fetch is still current: a failed one is
   * retried on the next open, and any count the stream sent since (a
   * notification that arrived) fetches again, so "Mark all read" never clears
   * unseen ones.
   */
  const load = useCallback(async () => {
    const version = streamVersion.current;
    if (loadedVersion.current === version) return;
    const res = await fetch('/api/notifications?limit=20');
    if (!res.ok) return;
    const data = await res.json();
    setNotifications(data.notifications ?? []);
    loadedVersion.current = version;
  }, []);

  const markRead = useCallback(async (id: string) => {
    await fetch(`/api/notifications/${id}/read`, { method: 'PATCH' });
    setNotifications((prev) => prev.map((n) => (n.id === id ? { ...n, isRead: true } : n)));
    setUnreadCount((c) => Math.max(0, c - 1));
  }, []);

  /** The Archived tab's list, fetched each time it opens (it changes on every "Clear all"). */
  const loadArchived = useCallback(async () => {
    const res = await fetch('/api/notifications?archived=true&limit=20');
    if (!res.ok) return;
    const data = await res.json();
    setArchived(data.notifications ?? []);
  }, []);

  /**
   * "Clear all": the loaded inbox rows move to Archived, read. Then the
   * inbox is fetched again, showing any notifications that weren't loaded.
   */
  const clearAll = useCallback(async () => {
    const ids = notifications.map((n) => n.id);
    if (ids.length === 0) return;
    const res = await fetch('/api/notifications/archive-all', {
      method: 'PATCH',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ ids }),
    });
    if (!res.ok) return;
    const data = await res.json();
    setNotifications([]);
    setUnreadCount(data.unreadCount ?? 0);
    // Stale now: the Archived tab fetches again when it next opens.
    setArchived(null);
    loadedVersion.current = null;
    await load();
  }, [notifications, load]);

  return { unreadCount, notifications, archived, load, loadArchived, markRead, clearAll };
}

/** The count as a badge shows it. */
export function unreadBadge(count: number): string {
  return count > 99 ? '99+' : String(count);
}
