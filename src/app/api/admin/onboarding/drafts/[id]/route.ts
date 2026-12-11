import { NextResponse } from 'next/server';
import { z } from 'zod';
import { requireAdmin } from '@/lib/auth/require-admin';
import { getDraft } from '@/lib/onboarding/store';

/** One draft: its status and progress, and once ready its files, annotations and the metadata it came from. Admin-only. */
export async function GET(_request: Request, { params }: { params: Promise<{ id: string }> }) {
  const admin = await requireAdmin();
  if (admin instanceof NextResponse) return admin;
  const orgId = admin.orgId;

  const { id } = await params;
  // Not a uuid would be a database error, not a 404.
  if (!z.uuid().safeParse(id).success) return NextResponse.json({ error: 'Not found' }, { status: 404 });
  const draft = await getDraft(orgId, id);
  if (!draft) return NextResponse.json({ error: 'Not found' }, { status: 404 });
  return NextResponse.json({ draft });
}
