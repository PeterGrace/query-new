import { NextResponse } from 'next/server';
import { z } from 'zod';
import { requireAdmin } from '@/lib/auth/require-admin';
import { CONFIG_FILE_KEYS } from '@/lib/org-config/config-files';
import { getProposal, getProposalListItem } from '@/lib/org-config/proposals-store';
import { getLatestOrgConfigVersion, getOrgConfigVersion } from '@/lib/org-config/store';

// GET /api/admin/org-config/proposals/{id}: one proposal with what its review
// shows: the file at the version it was made on (base) and as it is now
// (latest), to diff against the proposed file. 404 for another org's.

export async function GET(_request: Request, { params }: { params: Promise<{ id: string }> }) {
  const admin = await requireAdmin();
  if (admin instanceof NextResponse) return admin;
  const { id } = await params;
  if (!z.uuid().safeParse(id).success) return NextResponse.json({ error: 'Proposal not found' }, { status: 404 });

  const [item, row, latest] = await Promise.all([getProposalListItem(admin.orgId, id), getProposal(admin.orgId, id), getLatestOrgConfigVersion(admin.orgId)]);
  if (!item || !row) return NextResponse.json({ error: 'Proposal not found' }, { status: 404 });
  const key = CONFIG_FILE_KEYS[row.file];
  const base = await getOrgConfigVersion(admin.orgId, row.baseVersion);
  return NextResponse.json({
    proposal: { ...item, proposedContent: row.proposedContent },
    // null: the version isn't the org's any more (never expected; the review then diffs against the latest).
    base: base ? base[key] : null,
    latest: latest ? { version: latest.version, content: latest[key], createdBy: latest.createdBy } : null,
  });
}
