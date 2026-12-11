import { NextResponse } from 'next/server';
import { requireAdmin } from '@/lib/auth/require-admin';
import { getOrgConfig } from '@/lib/org-config/current';
import { orgSecretsAvailable, OrgSecretsKeyError } from '@/lib/org-config/secret-crypto';
import { referencedOrgSecretNames } from '@/lib/org-config/secret-names';
import { listOrgSecretNames } from '@/lib/org-config/secrets';

/**
 * Names and update times only; values never leave the server. Also the names
 * the current org config references as "secret:NAME", so the UI can warn
 * before deleting one in use; null when the config can't be read. `available`
 * is false when ENCRYPTION_SECRET is unset, so the UI can say so up front
 * instead of failing on save. A key that is set but unusable (too short) is a
 * 500 whose error says how to fix it.
 */
export async function GET() {
  const admin = await requireAdmin();
  if (admin instanceof NextResponse) return admin;
  const orgId = admin.orgId;

  let available: boolean;
  try {
    available = orgSecretsAvailable();
  } catch (err) {
    if (err instanceof OrgSecretsKeyError) return NextResponse.json({ error: err.message }, { status: 500 });
    throw err;
  }
  const [secrets, referencedNames] = await Promise.all([
    listOrgSecretNames(orgId),
    // A stored config that no longer validates mustn't lock the admin out of
    // the secrets it may need fixing.
    getOrgConfig(orgId).then(referencedOrgSecretNames, () => null),
  ]);
  return NextResponse.json({ available, secrets, referencedNames });
}
