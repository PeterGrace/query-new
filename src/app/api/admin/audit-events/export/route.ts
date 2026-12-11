import { NextRequest, NextResponse } from 'next/server';
import { csvResponse, EXPORT_ROW_CAP, keysetCsvStream } from '@/lib/admin-log-export';
import { listAuditEvents, recordAuditEvent, type AuditEventRow } from '@/lib/audit';
import { requireAdmin } from '@/lib/auth/require-admin';
import { runWithOrg } from '@/lib/db/org-context';
import { parseListParams } from '@/lib/keyset';
import { auditEventFilters } from '../filters';

const COLUMNS = ['created_at', 'actor_email', 'action', 'target', 'metadata'];
const toRow = (e: AuditEventRow) => [e.createdAt, e.actorEmail, e.action, e.target, e.metadata];

/**
 * Settings → Admin → Audit log → Export: the rows the list shows for the same
 * filters (actor, action, from / to), as CSV, newest first, at most
 * EXPORT_ROW_CAP. Admin-only and the admin's org only. The export itself is
 * audited (audit.export) before any row is sent; if that write fails, nothing is.
 */
export async function GET(request: NextRequest) {
  const admin = await requireAdmin();
  if (admin instanceof NextResponse) return admin;

  const params = request.nextUrl.searchParams;
  const page = parseListParams(params);
  if ('error' in page) return NextResponse.json({ error: page.error }, { status: 400 });
  const filters = auditEventFilters(params, page);

  try {
    await recordAuditEvent({
      orgId: admin.orgId,
      actorEmail: admin.email,
      action: 'audit.export',
      metadata: {
        actor: filters.actorEmail ?? null,
        action: filters.action ?? null,
        from: filters.from?.toISOString() ?? null,
        to: filters.to?.toISOString() ?? null,
        rowCap: EXPORT_ROW_CAP,
      },
    });
  } catch {
    return NextResponse.json({ error: 'Could not record the export in the audit log; nothing was exported' }, { status: 500 });
  }

  const stream = keysetCsvStream({
    columns: COLUMNS,
    toRow,
    // Pages are read as the response streams, after this handler returns: in the admin's org (DB_RLS), not whatever scope the stream is read in.
    fetchPage: (limit, cursor) => runWithOrg(admin.orgId, () => listAuditEvents(admin.orgId, filters, { limit, cursor })),
  });
  return csvResponse(stream, 'audit-log');
}
