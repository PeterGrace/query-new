import { NextResponse } from 'next/server';
import { z } from 'zod';
import { requireAdmin } from '@/lib/auth/require-admin';
import { AccessChangeError } from '@/lib/roles/manage';
import { resendPendingMember } from '@/lib/roles/members';

// Restart a pending add's expiry (src/lib/roles/members.ts has the rules).
export async function POST(_request: Request, { params }: { params: Promise<{ id: string }> }) {
  const admin = await requireAdmin();
  if (admin instanceof NextResponse) return admin;

  const { id } = await params;
  if (!z.uuid().safeParse(id).success) {
    return NextResponse.json({ error: 'Invalid invite id' }, { status: 400 });
  }

  try {
    const pending = await resendPendingMember(admin.email, id, admin.orgId);
    return NextResponse.json({ pending });
  } catch (err) {
    if (err instanceof AccessChangeError) {
      return NextResponse.json({ error: err.message }, { status: err.status });
    }
    throw err;
  }
}
