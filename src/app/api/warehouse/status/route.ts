import { NextResponse } from 'next/server';
import { signedInSession } from '@/lib/auth/signed-in-session';
import { isAdmin } from '@/lib/admin';
import { ensureProfile } from '@/lib/db/ensure-profile';
import { resolveOrgId } from '@/lib/orgs/context';
import { isWarehouseConfigured } from '@/lib/warehouse/adapters/snowflake/resolve';

/**
 * For the landing page's "Connect a database": whether a warehouse is
 * configured, and whether the signed-in user can set one up. Says nothing
 * about the connection itself.
 */
export async function GET() {
  const session = await signedInSession();
  if (!session?.user?.email) {
    return NextResponse.json({ error: 'Unauthorized' }, { status: 401 });
  }
  const orgId = await resolveOrgId(await ensureProfile({ email: session.user.email }));
  const [configured, admin] = await Promise.all([isWarehouseConfigured(orgId), isAdmin(session.user.email, orgId)]);
  return NextResponse.json({ configured, canSetUp: admin });
}
