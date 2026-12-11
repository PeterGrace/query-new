import { redirect } from 'next/navigation';
import { signedInSession } from '@/lib/auth/signed-in-session';
import { getOrgAccess, isAdminRole } from '@/lib/admin';
import { ensureProfile } from '@/lib/db/ensure-profile';
import { resolveOrgId } from '@/lib/orgs/context';
import type { ProfileRole } from '@/lib/db/schema';
import { ADMIN_NAV, hasAdminRole } from './nav';

/**
 * Server-side gate for Settings → Admin, run by the layout and again by every
 * page (a layout alone doesn't guard a page: it isn't re-run on client
 * navigation between siblings). Checks the real session email, like the admin
 * APIs, so impersonation doesn't apply. Signed out → /login; not an enabled
 * admin or owner of the org → /settings; below the page's minRole (from ADMIN_NAV, by
 * `href`) → the admin area's start.
 */
export async function requireAdminPage(href?: string): Promise<{ email: string; orgId: string; role: ProfileRole }> {
  const session = await signedInSession();
  const email = session?.user?.email;
  if (!email) redirect('/login');

  const orgId = await resolveOrgId(await ensureProfile({ email }));
  const access = await getOrgAccess(email, orgId);
  if (!access || access.disabled || !isAdminRole(access.role)) redirect('/settings');

  if (href !== undefined) {
    const item = ADMIN_NAV.find((entry) => entry.href === href);
    // An href missing from ADMIN_NAV is a bug; refuse rather than guess its role.
    if (!item) throw new Error(`requireAdminPage: ${href} is not in ADMIN_NAV`);
    if (!hasAdminRole(access.role, item.minRole)) redirect('/settings/admin');
  }
  return { email, orgId, role: access.role };
}
