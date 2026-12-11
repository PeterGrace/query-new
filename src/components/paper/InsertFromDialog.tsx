'use client';

import { useEffect, useState } from 'react';
import { BarChart3, LayoutDashboard, MessageSquare, Table2 } from 'lucide-react';
import { Dialog, DialogContent, DialogDescription, DialogHeader, DialogTitle } from '@/components/ui/dialog';
import { SearchInput } from '@/components/ui/search-input';
import { formatDate } from '@/lib/format-date';
import type { Insertable } from '@/lib/paper/types';

export function InsertFromDialog({ open, onOpenChange, onInsert }: { open: boolean; onOpenChange: (open: boolean) => void; onInsert: (item: Insertable) => void }) {
  const [items, setItems] = useState<Insertable[] | null>(null);
  const [query, setQuery] = useState('');

  useEffect(() => {
    if (!open) return;
    const handle = setTimeout(() => {
      void fetch(`/api/papers/insertables${query.trim() ? `?q=${encodeURIComponent(query.trim())}` : ''}`)
        .then((r) => r.json())
        .then((d) => setItems(d.items ?? []))
        .catch(() => setItems([]));
    }, query ? 200 : 0);
    return () => clearTimeout(handle);
  }, [open, query]);

  return (
    <Dialog open={open} onOpenChange={onOpenChange}>
      <DialogContent className="sm:max-w-xl">
        <DialogHeader>
          <DialogTitle>Insert a chart or table</DialogTitle>
          <DialogDescription>A copy of something from your chats or dashboards. Its SQL comes along, so it can be refreshed here.</DialogDescription>
        </DialogHeader>
        <SearchInput value={query} onChange={(e) => setQuery(e.target.value)} placeholder="Search..." aria-label="Search charts and tables" />
        <div className="max-h-96 space-y-1 overflow-y-auto">
          {items === null && <p className="py-6 text-center text-sm text-muted-foreground">Loading…</p>}
          {items?.length === 0 && <p className="py-6 text-center text-sm text-muted-foreground">Nothing found. Charts you make in chats and dashboards show up here.</p>}
          {items?.map((item) => (
            <button
              key={`${item.source}:${item.id}`}
              type="button"
              onClick={() => {
                onInsert(item);
                onOpenChange(false);
              }}
              className="flex w-full items-center gap-3 rounded-md px-2 py-2 text-left hover:bg-accent"
            >
              <span className="flex h-8 w-8 shrink-0 items-center justify-center rounded-md border bg-background">
                {item.kind === 'table' ? <Table2 className="h-4 w-4" /> : <BarChart3 className="h-4 w-4" />}
              </span>
              <span className="min-w-0 flex-1">
                <span className="block truncate text-sm font-medium">{item.title}</span>
                <span className="flex items-center gap-1 truncate text-xs text-muted-foreground">
                  {item.source === 'dashboard' ? <LayoutDashboard className="h-3 w-3" /> : <MessageSquare className="h-3 w-3" />}
                  {item.from} · {formatDate(item.created_at)}{item.sql ? '' : ' · snapshot only'}
                </span>
              </span>
            </button>
          ))}
        </div>
      </DialogContent>
    </Dialog>
  );
}
