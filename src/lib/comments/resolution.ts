import type { SessionAccess } from '@/lib/sessions/access';
import type { ArtifactComment } from '@/types';

/** Comments still to deal with: open threads and their replies. Resolved threads are done. */
export function openCommentCount(threads: ArtifactComment[]): number {
  return threads.reduce((sum, c) => (c.resolved_at ? sum : sum + 1 + (c.replies?.length || 0)), 0);
}

/**
 * Who may resolve or reopen a thread: its author, or anyone who may edit the
 * session. Resolving hides the thread for everyone, so a read-only viewer may
 * only close their own.
 */
export function canResolveThread(access: SessionAccess | null, authorId: string, userId: string): boolean {
  if (!access?.canView) return false;
  return authorId === userId || access.role === 'owner' || access.role === 'editor';
}
