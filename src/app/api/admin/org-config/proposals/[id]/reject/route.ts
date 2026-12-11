import { NextResponse } from 'next/server';
import { z } from 'zod';
import { requireAdmin } from '@/lib/auth/require-admin';
import { rejectOrgConfigProposal } from '@/lib/org-config/proposals';

// POST /api/admin/org-config/proposals/{id}/reject: rejects a pending proposal,
// with an optional note for the audit log; `superseded` marks it overtaken by
// another change instead (after an accept found a conflict). Saves no config.

const BodySchema = z.strictObject({
  note: z.string().trim().max(1000).optional(),
  superseded: z.boolean().optional(),
});

export async function POST(request: Request, { params }: { params: Promise<{ id: string }> }) {
  const admin = await requireAdmin();
  if (admin instanceof NextResponse) return admin;
  const { id } = await params;
  if (!z.uuid().safeParse(id).success) return NextResponse.json({ error: 'Proposal not found' }, { status: 404 });

  let raw: unknown = {};
  const text = await request.text();
  if (text.trim()) {
    try {
      raw = JSON.parse(text);
    } catch {
      return NextResponse.json({ error: 'Body must be JSON' }, { status: 400 });
    }
  }
  const body = BodySchema.safeParse(raw);
  if (!body.success) return NextResponse.json({ error: 'Invalid request body' }, { status: 400 });

  const result = await rejectOrgConfigProposal(admin.orgId, id, admin.email, { note: body.data.note || null, superseded: body.data.superseded });
  switch (result.kind) {
    case 'rejected':
      return NextResponse.json({ status: result.status });
    case 'not-found':
      return NextResponse.json({ error: 'Proposal not found' }, { status: 404 });
    case 'not-pending':
      return NextResponse.json({ error: `This proposal was already ${result.status}.`, reason: 'not-pending', status: result.status }, { status: 409 });
  }
}
