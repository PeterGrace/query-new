import type { WorkflowSummary } from '@/types';

/**
 * Every app the org can see, from GET /api/workflows's lists. Others' 'org'
 * apps come back in `public`, but the user's own and the ones they were
 * invited to edit come back in `own` and `shared` whatever their visibility,
 * so the org-visible ones are picked out of those. Newest first, as the
 * dashboards are. Used by the home page's apps and the Apps page's Explore
 * tab, so "See all apps" opens the same list.
 */
export function orgVisibleApps(lists: {
  own?: WorkflowSummary[];
  shared?: WorkflowSummary[];
  public?: WorkflowSummary[];
}): WorkflowSummary[] {
  const isOrg = (app: WorkflowSummary) => app.visibility === 'org';
  return [...(lists.own ?? []).filter(isOrg), ...(lists.shared ?? []).filter(isOrg), ...(lists.public ?? [])].sort(
    (a, b) => b.updated_at.localeCompare(a.updated_at),
  );
}
