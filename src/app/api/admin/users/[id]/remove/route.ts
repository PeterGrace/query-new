import { NextResponse } from 'next/server';
import { z } from 'zod';
import { requireAdmin } from '@/lib/auth/require-admin';
import { AccessChangeError } from '@/lib/roles/manage';
import { removeMember } from '@/lib/roles/members';

// Remove a user, handing what they own to `reassignTo`. The rules (who may
// remove whom, always an active owner) live in src/lib/roles/members.ts; this
// only authenticates and validates the body.

const BodySchema = z.strictObject({ reassignTo: z.uuid() });

export async function POST(request: Request, { params }: { params: Promise<{ id: string }> }) {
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
    return NextResponse.json(await removeMember(admin.email, id, body.data.reassignTo, admin.orgId));
  } catch (err) {
    if (err instanceof AccessChangeError) {
      return NextResponse.json({ error: err.message }, { status: err.status });
    }
    throw err;
  }
}
