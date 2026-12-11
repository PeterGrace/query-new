/**
 * Who besides its owner and members may open a session or dashboard
 * (`view_access`), and whether every member of its org may edit it
 * (`edit_access`, src/lib/access/org-edit.ts). Edit 'org' implies view.
 *
 * - Sessions: view 'org' lets every org member view (and, from /api/chat,
 *   join as editor). Sessions are never anonymous.
 * - Dashboards: view 'org' lets every signed-in org member view; 'public'
 *   lets anyone with the link view, signed out or from another org.
 *
 * They replace the `is_public` and `org_can_edit` booleans (0068). Builds from
 * before then still read and write only the booleans, so a trigger keeps the
 * two in sync in the database; these helpers map between them in the API,
 * whose `is_public` / `org_can_edit` fields stay as they were.
 */
export const SESSION_VIEW_ACCESS = ['private', 'org'] as const;
export const DASHBOARD_VIEW_ACCESS = ['private', 'org', 'public'] as const;
export const EDIT_ACCESS = ['private', 'org'] as const;

export type SessionViewAccess = (typeof SESSION_VIEW_ACCESS)[number];
export type DashboardViewAccess = (typeof DASHBOARD_VIEW_ACCESS)[number];
export type EditAccess = (typeof EDIT_ACCESS)[number];

/** A session's former `is_public`: every org member may view it. */
export const sessionIsPublic = (viewAccess: string) => viewAccess === 'org';

/** A dashboard's former `is_public`: anyone with the link may view it. */
export const dashboardIsPublic = (viewAccess: string) => viewAccess === 'public';

/** The former `org_can_edit`, of a session or a dashboard. */
export const orgCanEdit = (editAccess: string) => editAccess === 'org';

export const editAccessFromOrgCanEdit = (orgCanEdit: boolean): EditAccess => (orgCanEdit ? 'org' : 'private');

/**
 * A dashboard's view_access after a request's `is_public` flag, as the trigger
 * maps an older build's write: true makes it 'public'; false makes a public
 * dashboard private and leaves an 'org' one (whose is_public is already false)
 * as it is.
 */
export function applyDashboardIsPublic(current: DashboardViewAccess, isPublic: boolean): DashboardViewAccess {
  if (isPublic) return 'public';
  return current === 'public' ? 'private' : current;
}
