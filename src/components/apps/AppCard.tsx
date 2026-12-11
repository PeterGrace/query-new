'use client';

import Link from 'next/link';
import { useRouter } from 'next/navigation';
import { AppWindow, Bookmark, Bot, PencilRuler, Settings2, Trash2 } from 'lucide-react';
import { Button } from '@/components/ui/button';
import type { WorkflowSummary } from '@/types';
import { formatDate } from '@/lib/format-date';
import { useAppBookmark } from '@/hooks/useAppBookmark';

function authorDisplay(email: string | null | undefined): string {
  if (!email) return 'Unknown';
  const at = email.indexOf('@');
  return at > 0 ? email.slice(0, at) : email;
}

/**
 * Apps-list card. Same anatomy as DashboardCard (16:9 thumbnail, title,
 * two-line description, author/date row, hover actions) so Apps and
 * Dashboards read as one system.
 */
export function AppCard({
  app,
  variant,
  layout = 'stacked',
  onDelete,
  onBookmarkChange,
}: {
  app: WorkflowSummary;
  variant: 'mine' | 'shared' | 'public';
  /** `row`: text on the left third, the screenshot on the right (the home page), as DashboardCard. */
  layout?: 'stacked' | 'row';
  onDelete?: (id: string) => void;
  onBookmarkChange?: (id: string, bookmarked: boolean) => void;
}) {
  const router = useRouter();
  const canEdit = app.role === 'owner' || app.role === 'editor';
  // Someone else's app can be kept in My Apps; one's own is there already.
  const canBookmark = app.role !== 'owner';
  const bookmark = useAppBookmark(app.id, !!app.is_bookmarked, onBookmarkChange);
  // Buttons, not nested links: the whole card is already a link.
  const go = (to: string) => (e: React.MouseEvent) => {
    e.preventDefault();
    e.stopPropagation();
    router.push(to);
  };
  // Apps open on the app; agent-only workflows open on their chat.
  const href = app.has_app ? `/workflows/${app.id}?view=app` : `/workflows/${app.id}?view=chat`;

  const handleBookmark = (e: React.MouseEvent) => {
    e.preventDefault();
    e.stopPropagation();
    void bookmark.toggle();
  };

  const handleDelete = (e: React.MouseEvent) => {
    e.preventDefault();
    e.stopPropagation();
    if (!onDelete) return;
    if (!confirm('Delete this app? This cannot be undone.')) return;
    onDelete(app.id);
  };

  const preview = (
    <>
      {app.has_thumbnail ? (
        // eslint-disable-next-line @next/next/no-img-element -- authenticated API image, not a static asset
        <img
          src={`/api/workflows/${app.id}/thumbnail?v=${encodeURIComponent(app.updated_at)}`}
          alt=""
          loading="lazy"
          className="h-full w-full object-cover object-top"
        />
      ) : (
        <div className="flex h-full w-full items-center justify-center text-muted-foreground/50">
          {app.has_app ? <AppWindow className="h-10 w-10" /> : <Bot className="h-10 w-10" />}
        </div>
      )}
      <div className="absolute left-2 top-2 flex gap-1">
        {!app.has_app && (
          <span className="rounded-md bg-background/90 px-1.5 py-0.5 text-xs text-muted-foreground backdrop-blur-sm">Agent only</span>
        )}
      </div>
      {(canEdit || canBookmark) && (
        <div className="absolute right-2 top-2 flex gap-1 opacity-100 transition-opacity md:opacity-0 md:focus-within:opacity-100 md:group-hover:opacity-100">
          {canBookmark && (
            <Button
              variant="secondary"
              size="icon"
              className="h-9 w-9 md:h-7 md:w-7"
              onClick={handleBookmark}
              disabled={bookmark.busy}
              title={bookmark.bookmarked ? 'Remove bookmark' : 'Bookmark to My Apps'}
              aria-label={bookmark.bookmarked ? 'Remove bookmark' : 'Bookmark to My Apps'}
              aria-pressed={bookmark.bookmarked}
            >
              <Bookmark className={`h-3.5 w-3.5 ${bookmark.bookmarked ? 'fill-current' : ''}`} />
            </Button>
          )}
          {canEdit && (
            <>
              <Button variant="secondary" size="icon" className="h-9 w-9 md:h-7 md:w-7" onClick={go(`/double-agent?workflow=${app.id}`)} title="Edit in builder">
                <PencilRuler className="h-3.5 w-3.5" />
              </Button>
              <Button variant="secondary" size="icon" className="h-9 w-9 md:h-7 md:w-7" onClick={go(`/workflows/${app.id}?edit=1`)} title="Agent settings">
                <Settings2 className="h-3.5 w-3.5" />
              </Button>
            </>
          )}
          {onDelete && app.role === 'owner' && (
            <Button variant="secondary" size="icon" className="h-9 w-9 md:h-7 md:w-7" onClick={handleDelete} title="Delete">
              <Trash2 className="h-3.5 w-3.5 text-muted-foreground hover:text-destructive" />
            </Button>
          )}
        </div>
      )}
    </>
  );

  // My Apps holds bookmarked apps too: those still say whose they are.
  const author = variant !== 'mine' || app.role !== 'owner' ? `by ${authorDisplay(app.author_email)}` : null;

  if (layout === 'row') {
    return (
      <Link href={href} className="group block h-full">
        <div className="flex h-full gap-4 rounded-xl border bg-card p-3 transition-colors hover:border-foreground/30">
          <div className="flex w-1/3 min-w-0 flex-col gap-1 py-1 pl-1">
            <h3 className="line-clamp-2 text-sm font-medium leading-snug">{app.name}</h3>
            {app.description && <p className="line-clamp-3 text-xs text-muted-foreground">{app.description}</p>}
            <div className="mt-auto pt-1 text-xs text-muted-foreground">
              {author && <p className="truncate">{author}</p>}
              <p>{formatDate(app.updated_at)}</p>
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
    <Link href={href} className="group block">
      <div className="overflow-hidden rounded-lg border bg-card transition-colors hover:border-foreground/30">
        <div className="relative aspect-[16/9] bg-muted">{preview}</div>
        <div className="space-y-1 p-4">
          <h3 className="truncate font-medium">{app.name}</h3>
          {app.description && <p className="line-clamp-2 text-sm text-muted-foreground">{app.description}</p>}
          <div className="flex items-center justify-between pt-1 text-xs text-muted-foreground">
            <span>{author}</span>
            <span>{formatDate(app.updated_at)}</span>
          </div>
        </div>
      </div>
    </Link>
  );
}
