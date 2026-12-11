import { NextResponse } from 'next/server';
import { z } from 'zod';
import { requireAdmin } from '@/lib/auth/require-admin';
import { PROFILE_ROLES } from '@/lib/db/schema';
import { AccessChangeError } from '@/lib/roles/manage';
import { preAddMember } from '@/lib/roles/members';

// Add a member before their first sign-in. The rules (who may grant what, who
// can't be added) live in src/lib/roles/members.ts; this only authenticates and
// validates the body.

const BodySchema = z.strictObject({
  email: z.string().trim().pipe(z.email()),
  role: z.enum(PROFILE_ROLES),
});

export async function POST(request: Request) {
  const admin = await requireAdmin();
  if (admin instanceof NextResponse) return admin;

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
    const pending = await preAddMember(admin.email, body.data, admin.orgId);
    return NextResponse.json({ pending }, { status: 201 });
  } catch (err) {
    if (err instanceof AccessChangeError) {
      return NextResponse.json({ error: err.message }, { status: err.status });
    }
    throw err;
  }
}
