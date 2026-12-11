'use client';

import { Bookmark } from 'lucide-react';
import { Button } from '@/components/ui/button';
import { useAppBookmark } from '@/hooks/useAppBookmark';
import { cn } from '@/lib/utils';

/**
 * An app's bookmark in its header: an icon button ahead of Share, as
 * DashboardHeader's, so both kinds of page keep it in the same place.
 */
export function AppBookmarkButton({
  appId,
  initial,
  onChange,
}: {
  appId: string;
  initial: boolean;
  onChange?: (id: string, bookmarked: boolean) => void;
}) {
  const { bookmarked, busy, toggle } = useAppBookmark(appId, initial, onChange);
  const label = bookmarked ? 'Remove bookmark' : 'Bookmark to My Apps';
  return (
    <Button
      variant="ghost"
      size="icon"
      onClick={toggle}
      disabled={busy}
      className="h-9 w-9 md:h-8 md:w-8"
      title={label}
      aria-label={label}
      aria-pressed={bookmarked}
    >
      <Bookmark className={cn('h-4 w-4', bookmarked && 'fill-current')} />
    </Button>
  );
}
