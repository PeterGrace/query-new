import { NextRequest, NextResponse } from 'next/server';
import { z } from 'zod';
import { getAuthenticatedUser } from '@/lib/db/helpers';
import { AccessChangeError } from '@/lib/roles/manage';
import { deleteOwnAccount } from '@/lib/roles/account-deletion';

const DeleteSchema = z.strictObject({ confirmEmail: z.string().max(320) });

/**
 * Settings → Account → Delete account: the signed-in person deletes their own
 * account, typing their email to confirm (src/lib/roles/account-deletion.ts
 * says what is deleted, moved and kept). 409 names the orgs they must hand
 * over first. The client signs out after.
 */
export async function DELETE(request: NextRequest) {
  const user = await getAuthenticatedUser();
  if (!user) return NextResponse.json({ error: 'Unauthorized' }, { status: 401 });
  // It would delete the impersonated person's account.
  if (user.isImpersonating) return NextResponse.json({ error: 'Cannot delete an account while impersonating' }, { status: 403 });

  const body = DeleteSchema.safeParse(await request.json().catch(() => null));
  if (!body.success) return NextResponse.json({ error: 'Invalid request body' }, { status: 400 });

  try {
    const { reassigned } = await deleteOwnAccount({ profileId: user.id, email: user.email, confirmEmail: body.data.confirmEmail });
    return NextResponse.json({ deleted: true, reassignedOrgs: reassigned.length });
  } catch (err) {
    if (err instanceof AccessChangeError) return NextResponse.json({ error: err.message }, { status: err.status });
    throw err;
  }
}
