import { NextResponse } from 'next/server';
import { z } from 'zod';
import { requireAdmin } from '@/lib/auth/require-admin';
import { PROFILE_ROLES } from '@/lib/db/schema';
import { AccessChangeError, changeUserAccess } from '@/lib/roles/manage';

// Change one user's role and/or disabled state. The rules (who may grant what,
// no self-changes, always an active owner) live in src/lib/roles/manage.ts;
// this only authenticates and validates the body.

const BodySchema = z
  .strictObject({
    role: z.enum(PROFILE_ROLES).optional(),
    disabled: z.boolean().optional(),
  })
  .refine((b) => b.role !== undefined || b.disabled !== undefined, 'Send role and/or disabled');

export async function PATCH(request: Request, { params }: { params: Promise<{ id: string }> }) {
  const admin = await requireAdmin();
  if (admin instanceof NextResponse) return admin;

  const { id } = await params;
  if (!z.uuid().safeParse(id).success) {
    return NextResponse.json({ error: 'Invalid user id' }, { status: 400 });
  }

  let raw: unknown;
  try {
    raw = await request.json();
  } catch {
    return NextResponse.json({ error: 'Body must be JSON' }, { status: 400 });
  }
  const body = BodySchema.safeParse(raw);
  if (!body.success) {
    return NextResponse.json(
      { error: 'Invalid request body', issues: body.error.issues.map((i) => ({ path: i.path.join('.'), message: i.message })) },
      { status: 400 },
    );
  }

  try {
    const user = await changeUserAccess(admin.email, id, body.data, admin.orgId);
    return NextResponse.json({ user });
  } catch (err) {
    if (err instanceof AccessChangeError) {
      return NextResponse.json({ error: err.message }, { status: err.status });
    }
    throw err;
  }
}
