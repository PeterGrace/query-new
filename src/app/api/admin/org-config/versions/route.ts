import { NextResponse } from 'next/server';
import { requireAdmin } from '@/lib/auth/require-admin';
import { PACK_ACTOR } from '@/lib/org-config/bootstrap';
import { ORG_CONFIG_SCHEMA_VERSION } from '@/lib/org-config/schema';
import { listOrgConfigVersions } from '@/lib/org-config/store';

/**
 * Every stored version, newest first, with the schema each was saved under,
 * this build's schema version (a newer one can't be restored here) and
 * whether the latest is the deployment's pack (restoring makes it admin-owned).
 */
export async function GET() {
  const admin = await requireAdmin();
  if (admin instanceof NextResponse) return admin;
  const orgId = admin.orgId;

  const versions = await listOrgConfigVersions(orgId);
  return NextResponse.json({
    versions,
    schemaVersion: ORG_CONFIG_SCHEMA_VERSION,
    packOwned: versions[0]?.createdBy === PACK_ACTOR,
  });
}
