'use client';

import { createContext, useMemo } from 'react';
import { useSearchParams } from 'next/navigation';
import { parseLinkedComment, type LinkedComment } from '@/lib/comments/deep-link';

/**
 * The comment the page's URL links to (a notification's link). Read from the
 * router, not once from window.location: following a link to the page that is
 * already open (the bell's router.push) changes only the query, which keeps
 * the page mounted, so the page has to react to it.
 */
export function useLinkedComment(): LinkedComment {
  const search = useSearchParams()?.toString() ?? '';
  return useMemo(() => parseLinkedComment(search), [search]);
}

/** The chat page's linked comment, for the messages it renders; none elsewhere. */
export const LinkedCommentContext = createContext<LinkedComment>(parseLinkedComment(''));
