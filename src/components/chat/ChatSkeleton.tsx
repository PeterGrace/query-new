'use client';

import { usePathname } from 'next/navigation';
import { Skeleton } from '@/components/ui/skeleton';
import { InputAreaSkeleton } from '@/components/chat/InputArea';
import { CHAT_COLUMN } from '@/components/chat/chat-column';
import { useShowsHistory } from '@/hooks/useSidebar';
import { cn } from '@/lib/utils';

/**
 * `showHeader` is for callers that already render the real AppHeader and only
 * need the body placeholder — otherwise the page would show two headers.
 *
 * Beside the history panel the header mirrors AppHeader's `navInSidebar`: from
 * md up the menu button is gone, and the home page has no header at all.
 */
export function ChatSkeleton({ showHeader = true }: { showHeader?: boolean }) {
  const pathname = usePathname();
  const navInSidebar = useShowsHistory();
  return (
    <div className="flex flex-col flex-1 min-h-0">
      {showHeader && (
        <div className={cn('flex items-center justify-between px-4 py-3 border-b', navInSidebar && pathname === '/' && 'md:hidden')}>
          <div className="flex items-center gap-2">
            <Skeleton className={cn('h-9 w-9 rounded-md', navInSidebar && 'md:hidden')} />
            <Skeleton className="h-5 w-32" />
          </div>
          <Skeleton className="h-9 w-9 rounded-md" />
        </div>
      )}

      {/* Messages skeleton, on the conversation's column */}
      <div className={cn(CHAT_COLUMN, 'flex-1 space-y-6 px-4 py-8 sm:px-6')}>
        <MessageSkeleton isUser={true} />
        <MessageSkeleton isUser={false} />
      </div>

      <div className="flex-shrink-0">
        <InputAreaSkeleton variant={pathname.startsWith('/chat/') ? 'chat' : 'default'} />
      </div>
    </div>
  );
}

/** A prompt bubble at the right, or an answer's header card across the column. */
function MessageSkeleton({ isUser }: { isUser: boolean }) {
  return isUser ? (
    <div className="flex justify-end">
      <Skeleton className="h-12 w-64 rounded-2xl" />
    </div>
  ) : (
    <Skeleton className="h-48 w-full rounded-2xl" />
  );
}
