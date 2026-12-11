import { NextResponse } from 'next/server';
import { requireAdmin } from '@/lib/auth/require-admin';
import { listPendingProposals } from '@/lib/org-config/proposals-store';

// Settings → Admin → Config files: GET lists the org's pending agent-proposed
// edits (src/lib/org-config/proposals.ts), newest first; ./[id] reads one,
// ./[id]/accept and ./[id]/reject decide it. Admin-only, checked on the real
// session email, and only ever the admin's own org's.

export async function GET() {
  const admin = await requireAdmin();
  if (admin instanceof NextResponse) return admin;
  const proposals = await listPendingProposals(admin.orgId);
  return NextResponse.json({ proposals, pending: proposals.length });
}
