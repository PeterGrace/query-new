import type { DashboardVersionSummary } from '@/types';

/** A version as the history list returns it, with who saved it. */
export interface DashboardVersionListItem extends DashboardVersionSummary {
  /** The author's email; null when no user saved it, or their profile is gone. */
  author_email: string | null;
  /**
   * Whether the viewer saved this version. Decided on the server by profile id:
   * the client's session id is the email for dev-credentials sign-ins, so it
   * can't be compared with author_user_id.
   */
  author_is_viewer: boolean;
}

/** Who a version-history row names as its author. */
export function versionAuthorLabel(
  v: Pick<DashboardVersionListItem, 'author_kind' | 'author_email' | 'author_is_viewer'>,
): string {
  if (v.author_kind === 'agent') return 'Agent';
  if (v.author_kind === 'baseline') return 'Baseline';
  if (v.author_is_viewer) return 'You';
  return v.author_email ? v.author_email.split('@')[0] : 'Someone';
}
