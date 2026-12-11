'use client';

import { useCallback, useEffect, useRef, useState } from 'react';
import { EXPORT_ROW_CAP } from '@/lib/admin-log-export';

// Shared by Settings → Admin → Audit log and Query history: one page at a
// time from a keyset-paged admin list route ({ items, nextCursor }), "Load
// more" appending the next.

export interface LogFilters {
  [key: string]: string;
}

/** The query string for `filters` (empty ones left out); `from` / `to` are yyyy-mm-dd days, `to` inclusive. */
export function filterParams(filters: LogFilters): URLSearchParams {
  const params = new URLSearchParams();
  for (const [key, value] of Object.entries(filters)) {
    if (!value) continue;
    if (key === 'from') params.set('from', new Date(`${value}T00:00:00`).toISOString());
    else if (key === 'to') {
      // The API's `to` is exclusive: the start of the next day.
      const next = new Date(`${value}T00:00:00`);
      next.setDate(next.getDate() + 1);
      params.set('to', next.toISOString());
    } else params.set(key, value.trim());
  }
  return params;
}

/** The export route's URL for `filters`: the same query string as the list's first page. */
export function exportUrl(url: string, filters: LogFilters): string {
  const query = filterParams(filters).toString();
  return query ? `${url}?${query}` : url;
}

export const EXPORT_TITLE = `Download the rows matching the filters as CSV (the newest ${EXPORT_ROW_CAP.toLocaleString('en-US')} at most)`;

interface Loaded<T> {
  /** The query string these rows are for: a new filter's first page replaces them. */
  query: string;
  items: T[];
  nextCursor: string | null;
  error: string | null;
}

async function fetchPage<T>(url: string, query: string, cursor: string | null): Promise<{ items: T[]; nextCursor: string | null }> {
  const params = new URLSearchParams(query);
  if (cursor) params.set('cursor', cursor);
  const res = await fetch(`${url}?${params}`);
  const data = await res.json();
  if (!res.ok) throw new Error(data.error ?? 'Could not load');
  return { items: data.items, nextCursor: data.nextCursor ?? null };
}

export function useAdminLogList<T>(url: string, filters: LogFilters) {
  const query = filterParams(filters).toString();
  const [loaded, setLoaded] = useState<Loaded<T> | null>(null);
  const [loadingMore, setLoadingMore] = useState(false);
  // Only the newest request may land, so a slow page can't overwrite a new filter's results.
  const request = useRef(0);

  useEffect(() => {
    const id = ++request.current;
    fetchPage<T>(url, query, null).then(
      (page) => id === request.current && setLoaded({ query, ...page, error: null }),
      (err) => id === request.current && setLoaded({ query, items: [], nextCursor: null, error: err instanceof Error ? err.message : 'Could not load' }),
    );
  }, [url, query]);

  const current = loaded?.query === query ? loaded : null;

  const loadMore = useCallback(async () => {
    if (!current?.nextCursor) return;
    const id = ++request.current;
    setLoadingMore(true);
    try {
      const page = await fetchPage<T>(url, query, current.nextCursor);
      if (id === request.current) setLoaded({ query, items: [...current.items, ...page.items], nextCursor: page.nextCursor, error: null });
    } catch (err) {
      if (id === request.current) setLoaded({ ...current, error: err instanceof Error ? err.message : 'Could not load' });
    } finally {
      setLoadingMore(false);
    }
  }, [url, query, current]);

  return {
    items: current?.items ?? [],
    loading: !current || loadingMore,
    error: current?.error ?? null,
    hasMore: Boolean(current?.nextCursor),
    loadMore: () => void loadMore(),
  };
}

export function formatLogDate(iso: string): string {
  return new Date(iso).toLocaleString(undefined, { dateStyle: 'medium', timeStyle: 'medium' });
}
