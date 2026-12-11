import { NextResponse } from 'next/server';
import { getOrgAccess } from '@/lib/admin';
import { SINGLE_ORG_ID } from '@/lib/db/schema';
import { requireAdmin } from '@/lib/auth/require-admin';
import { listUsers } from '@/lib/roles/manage';
import { listPendingMembers } from '@/lib/roles/members';

// Every user with role, disabled state and last activity, for the impersonation
// switcher and the Users card, plus the people added who haven't signed in
// yet. Admin-only, checked on the real session email (impersonation doesn't
// apply here).
export async function GET() {
  const admin = await requireAdmin();
  if (admin instanceof NextResponse) return admin;

  const [users, pending, access] = await Promise.all([
    listUsers(admin.orgId),
    listPendingMembers(admin.orgId),
    getOrgAccess(admin.email, admin.orgId),
  ]);
  return NextResponse.json({
    users,
    pending,
    // Disabling is per account: only the deployment's own org manages accounts.
    viewer: { email: admin.email, role: access?.role ?? null, canDisable: admin.orgId === SINGLE_ORG_ID },
  });
}
