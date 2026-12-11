import { NextResponse } from 'next/server';
import { signedInSession } from '@/lib/auth/signed-in-session';
import { isAdmin } from '@/lib/admin';
import { authSessionIdOf } from '@/lib/auth/revoked-tokens';
import { ensureProfile } from '@/lib/db/ensure-profile';
import { resolveOrgId } from '@/lib/orgs/context';

/**
 * For admin-only API routes: the signed-in admin's email, profile id, the org
 * they administer and their sign-in's sid, or the response to return instead
 * (401 signed out, 403 not an admin of it). Act in `orgId`, the org the check was made in. It checks the real session
 * email, so impersonating another user never changes who counts as an admin.
 *
 *   const admin = await requireAdmin();
 *   if (admin instanceof NextResponse) return admin;
 */
export async function requireAdmin(): Promise<{ email: string; profileId: string; orgId: string; authSessionId?: string } | NextResponse> {
  const session = await signedInSession();
  const email = session?.user?.email;
  if (!email) return NextResponse.json({ error: 'Unauthorized' }, { status: 401 });
  const profile = await ensureProfile({ email });
  const orgId = await resolveOrgId(profile);
  if (!(await isAdmin(email, orgId))) return NextResponse.json({ error: 'Forbidden' }, { status: 403 });
  return { email, profileId: profile.id, orgId, authSessionId: authSessionIdOf(session) };
}
