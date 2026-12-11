import { NextResponse } from 'next/server';
import { listDeletedOrgs } from '@/lib/orgs/deletion';
import { requirePlatformAdmin } from '@/lib/platform/admins';

/** Platform admins: the deleted orgs still waiting for their purge, with when it runs. */
export async function GET() {
  const admin = await requirePlatformAdmin();
  if (admin instanceof NextResponse) return admin;
  const orgs = await listDeletedOrgs();
  return NextResponse.json({
    orgs: orgs.map((org) => ({ ...org, deletedAt: org.deletedAt.toISOString(), purgeAfter: org.purgeAfter.toISOString() })),
  });
}
