import { NextRequest, NextResponse } from 'next/server';
import { z } from 'zod';
import { requireAdmin } from '@/lib/auth/require-admin';
import { OrgDeletionError, requestOrgDeletion } from '@/lib/orgs/deletion';

const DeleteSchema = z.strictObject({ confirmSlug: z.string().max(100) });

/**
 * Settings → Admin → Delete organization: an owner deletes the org they act
 * in, typing its slug to confirm (src/lib/orgs/deletion.ts). It stops working
 * at once and is purged ORG_DELETION_RETENTION_DAYS later; until then a
 * platform admin can restore it. The owner check is the real session's
 * (requireAdmin), and requestOrgDeletion repeats it under the org row's lock.
 */
export async function POST(request: NextRequest) {
  const admin = await requireAdmin();
  if (admin instanceof NextResponse) return admin;

  const body = DeleteSchema.safeParse(await request.json().catch(() => null));
  if (!body.success) return NextResponse.json({ error: 'Invalid request body' }, { status: 400 });

  try {
    const { deletedAt, purgeAfter } = await requestOrgDeletion({ orgId: admin.orgId, actorEmail: admin.email, confirmSlug: body.data.confirmSlug });
    return NextResponse.json({ deletedAt: deletedAt.toISOString(), purgeAfter: purgeAfter.toISOString() });
  } catch (err) {
    if (err instanceof OrgDeletionError) return NextResponse.json({ error: err.message }, { status: err.status });
    throw err;
  }
}
