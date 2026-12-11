'use client';

import { useState } from 'react';
import Link from 'next/link';
import { useRouter } from 'next/navigation';
import { Button } from '@/components/ui/button';
import { Bookmark, Copy, LayoutDashboard, Trash2 } from 'lucide-react';
import { CertifiedBadge } from './CertifiedBadge';
import { toastWidgetWarnings } from './widget-warnings';
import { LabelChipList } from '@/components/labels/LabelChip';
import { Label } from '@/types';
import { formatDate } from '@/lib/format-date';

export interface DashboardCardData {
  id: string;
  title: string;
  description: string | null;
  thumbnail: string | null;
  updated_at: string;
  author?: { email: string | null } | null;
  widget_count?: number;
  bookmark_count?: number;
  certified_by?: string | null;
  certified_at?: string | null;
  is_bookmarked?: boolean;
  labels?: Label[];
}

interface DashboardCardProps {
  dashboard: DashboardCardData;
  variant: 'mine' | 'public';
  /** `row`: text on the left third, the screenshot on the right (the home page). */
  layout?: 'stacked' | 'row';
  onDelete?: (id: string) => void;
  onBookmarkChange?: (id: string, bookmarked: boolean, newCount: number) => void;
}

function authorDisplay(email: string | null | undefined): string {
  if (!email) return 'Unknown';
  const at = email.indexOf('@');
  return at > 0 ? email.slice(0, at) : email;
}

export function DashboardCard({ dashboard: d, variant, layout = 'stacked', onDelete, onBookmarkChange }: DashboardCardProps) {
  const router = useRouter();
  const [duplicating, setDuplicating] = useState(false);
  const [bookmarked, setBookmarked] = useState(d.is_bookmarked ?? false);
  const [bookmarkCount, setBookmarkCount] = useState(d.bookmark_count ?? 0);
  const [bookmarking, setBookmarking] = useState(false);

  const handleDuplicate = async (e: React.MouseEvent) => {
    e.preventDefault();
    e.stopPropagation();
    if (duplicating) return;
    setDuplicating(true);
    try {
      const res = await fetch(`/api/dashboards/${d.id}/duplicate`, { method: 'POST' });
      if (!res.ok) throw new Error('Duplicate failed');
      const copy = await res.json();
      toastWidgetWarnings('Dashboard duplicated', copy.warnings);
      router.push(`/dashboard/${copy.id}`);
    } catch {
      setDuplicating(false);
    }
  };

  const handleDelete = (e: React.MouseEvent) => {
    e.preventDefault();
    e.stopPropagation();
    if (!onDelete) return;
    if (!confirm('Delete this dashboard? This cannot be undone.')) return;
    onDelete(d.id);
  };

  const handleBookmark = async (e: React.MouseEvent) => {
    e.preventDefault();
    e.stopPropagation();
    if (bookmarking) return;
    setBookmarking(true);

    const wasBookmarked = bookmarked;
    setBookmarked(!wasBookmarked);
    setBookmarkCount((c) => c + (wasBookmarked ? -1 : 1));

    try {
      const res = await fetch(`/api/dashboards/${d.id}/bookmark`, {
        method: wasBookmarked ? 'DELETE' : 'POST',
      });
      if (!res.ok) throw new Error('Bookmark failed');
      const data = await res.json();
      setBookmarkCount(data.bookmark_count);
      onBookmarkChange?.(d.id, data.bookmarked, data.bookmark_count);
    } catch {
      setBookmarked(wasBookmarked);
      setBookmarkCount((c) => c + (wasBookmarked ? 1 : -1));
    } finally {
      setBookmarking(false);
    }
  };

  const actions = (
    // Bookmark/duplicate/delete were hover-only, so on touch they were
    // invisible yet still tappable in the card's top-right corner.
    <div className="absolute top-2 right-2 flex gap-1 opacity-100 md:opacity-0 md:group-hover:opacity-100 md:focus-within:opacity-100 transition-opacity">
      <Button
        variant="secondary"
        size="icon"
        className="h-9 w-9 md:h-7 md:w-7"
        onClick={handleBookmark}
        disabled={bookmarking}
        title={bookmarked ? 'Remove bookmark' : 'Bookmark'}
      >
        <Bookmark className={`h-3.5 w-3.5 ${bookmarked ? 'fill-current' : ''}`} />
      </Button>
      <Button
        variant="secondary"
        size="icon"
        className="h-9 w-9 md:h-7 md:w-7"
        onClick={handleDuplicate}
        disabled={duplicating}
        title="Duplicate"
      >
        <Copy className="h-3.5 w-3.5" />
      </Button>
      {variant === 'mine' && onDelete && (
        <Button
          variant="secondary"
          size="icon"
          className="h-9 w-9 md:h-7 md:w-7"
          onClick={handleDelete}
          title="Delete"
        >
          <Trash2 className="h-3.5 w-3.5 text-muted-foreground hover:text-destructive" />
        </Button>
      )}
    </div>
  );

  const preview = (
    <>
      {d.thumbnail ? (
        // eslint-disable-next-line @next/next/no-img-element
        <img
          src={d.thumbnail}
          alt=""
          loading="lazy"
          className="h-full w-full object-cover"
        />
      ) : (
        <div className="flex h-full w-full items-center justify-center text-muted-foreground/50">
          <LayoutDashboard className="h-10 w-10" />
        </div>
      )}
      {d.certified_by && (
        <div className="absolute top-2 left-2 bg-background/90 backdrop-blur-sm rounded-md px-1.5 py-0.5">
          <CertifiedBadge certifiedAt={d.certified_at} size="sm" />
        </div>
      )}
      {actions}
    </>
  );

  const author = variant === 'public' ? `by ${authorDisplay(d.author?.email)}` : null;
  // Date first, the bookmark count at the far edge. The row card's narrow
  // text column gives the author a line of its own, so the date never truncates.
  const meta = (
    <div className="flex items-center justify-between gap-2 pt-1 text-xs text-muted-foreground">
      <span className="truncate">
        {layout === 'stacked' && author && `${author} · `}
        {formatDate(d.updated_at)}
      </span>
      {bookmarkCount > 0 && (
        <span className="flex shrink-0 items-center gap-0.5">
          <Bookmark className="h-3 w-3" />
          {bookmarkCount}
        </span>
      )}
    </div>
  );

  if (layout === 'row') {
    // The screenshot is what people recognise a dashboard by, so it gets two
    // thirds; the text takes the left third.
    return (
      <Link href={`/dashboard/${d.id}`} className="group block h-full">
        <div className="flex h-full gap-4 rounded-xl border bg-card p-3 transition-colors hover:border-foreground/30">
          <div className="flex w-1/3 min-w-0 flex-col gap-1 py-1 pl-1">
            <h3 className="line-clamp-2 text-sm font-medium leading-snug">{d.title}</h3>
            {d.description && (
              <p className="line-clamp-3 text-xs text-muted-foreground">{d.description}</p>
            )}
            {d.labels && d.labels.length > 0 && (
              <LabelChipList labels={d.labels} max={2} className="pt-1" />
            )}
            <div className="mt-auto">
              {author && <p className="truncate text-xs text-muted-foreground">{author}</p>}
              {meta}
            </div>
          </div>
          <div className="relative aspect-[16/9] w-2/3 shrink-0 overflow-hidden rounded-lg border bg-muted">
            {preview}
          </div>
        </div>
      </Link>
    );
  }

  return (
    <Link href={`/dashboard/${d.id}`} className="group block">
      <div className="border rounded-lg overflow-hidden hover:border-foreground/30 transition-colors bg-card">
        <div className="relative aspect-[16/9] bg-muted">{preview}</div>
        <div className="p-4 space-y-1">
          <h3 className="font-medium truncate">{d.title}</h3>
          {d.description && (
            <p className="text-sm text-muted-foreground line-clamp-2">{d.description}</p>
          )}
          {d.labels && d.labels.length > 0 && (
            <LabelChipList labels={d.labels} max={3} className="pt-1" />
          )}
          {meta}
        </div>
      </div>
    </Link>
  );
}
