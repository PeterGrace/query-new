import { WORKFLOW_VISIBILITIES } from '@/lib/org-config/schema';

/**
 * Who besides its members (the owner and invited editors) can open a workflow
 * app: view it, run its saved queries, ask its agent, chat with it.
 *
 * - 'private': nobody else.
 * - 'link': anyone signed in who has its link. Not listed in Explore.
 * - 'org': anyone signed in, and listed in everyone's Explore tab.
 *
 * Only the org's email domains can sign in, and an install is one org, so
 * 'link' and 'org' grant the same access and differ only in discoverability.
 * The link is the app's id, not a secret: 'link' means unlisted, not "only
 * people sent a token".
 */
export type WorkflowVisibility = (typeof WORKFLOW_VISIBILITIES)[number];

export { WORKFLOW_VISIBILITIES };

export function isWorkflowVisibility(value: unknown): value is WorkflowVisibility {
  return (WORKFLOW_VISIBILITIES as readonly unknown[]).includes(value);
}

export type WorkflowRole = 'owner' | 'editor' | 'viewer';

/**
 * A user's role on a workflow app: their membership (owner or editor), else
 * viewer when the app's visibility lets non-members in. `inOrg` is whether
 * the user's email is in the org's allowed domains; outside it they get
 * nothing, membership included.
 */
export function decideWorkflowRole(
  { memberRole, visibility }: { memberRole: string | null; visibility: string },
  inOrg: boolean,
): WorkflowRole | null {
  if (!inOrg) return null;
  if (memberRole === 'owner' || memberRole === 'editor') return memberRole;
  // Anything but the two open values (the DB check allows none) stays closed.
  return visibility === 'link' || visibility === 'org' ? 'viewer' : null;
}

/** org.settings.workflowsDefaultVisibility; 'private' while no org config is saved. */
export async function getDefaultWorkflowVisibility(orgId: string): Promise<WorkflowVisibility> {
  // Imported lazily, as in src/lib/warehouse/adapters/snowflake/resolve.ts, so the pure helpers
  // here don't pull in the DB/LISTEN client.
  const { getOrgSection } = await import('@/lib/org-config/current');
  return (await getOrgSection(orgId, 'org'))?.settings.workflowsDefaultVisibility ?? 'private';
}

/**
 * Applies the `is_public` flag of the workflow-builder agent tools, whose
 * definitions predate visibility and stay as they are. It meant "listed in
 * Explore": true makes the app 'org'; false unlists an 'org' app to 'link'
 * and never opens a private one.
 */
export function applyIsPublic(current: WorkflowVisibility, isPublic: boolean | undefined): WorkflowVisibility {
  if (isPublic === undefined) return current;
  if (isPublic) return 'org';
  return current === 'org' ? 'link' : current;
}
