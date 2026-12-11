import { NextRequest, NextResponse } from 'next/server';
import { csvResponse, EXPORT_ROW_CAP, keysetCsvStream } from '@/lib/admin-log-export';
import { recordAuditEvent } from '@/lib/audit';
import { requireAdmin } from '@/lib/auth/require-admin';
import { runWithOrg } from '@/lib/db/org-context';
import { parseListParams } from '@/lib/keyset';
import { listWarehouseQueries, type WarehouseQueryRow } from '@/lib/warehouse/query-log';
import { queryHistoryFilters } from '../filters';

const COLUMNS = [
  'created_at', 'user_email', 'acting_user_email', 'purpose', 'sql_text', 'sql_truncated', 'sql_digest',
  'row_count', 'duration_ms', 'error_code', 'session_id', 'run_id', 'dashboard_id', 'scheduled_query_id', 'workflow_id', 'connection_id',
];
// sql_text as stored: a refused statement's is REFUSED_SQL_PLACEHOLDER, never its text.
const toRow = (q: WarehouseQueryRow) => [
  q.createdAt, q.userEmail, q.actingUserEmail, q.purpose, q.sqlText, q.sqlTruncated, q.sqlDigest,
  q.rowCount, q.durationMs, q.errorCode, q.sessionId, q.runId, q.dashboardId, q.scheduledQueryId, q.workflowId, q.connectionId,
];

/**
 * Settings → Admin → Query history → Export: the rows the list shows for the
 * same filters (user, purpose, connection, from / to), with their SQL, as CSV, newest
 * first, at most EXPORT_ROW_CAP. Admin-only and the admin's org only. The
 * export itself is audited (query_history.export) before any row is sent; if
 * that write fails, nothing is.
 */
export async function GET(request: NextRequest) {
  const admin = await requireAdmin();
  if (admin instanceof NextResponse) return admin;

  const params = request.nextUrl.searchParams;
  const page = parseListParams(params);
  if ('error' in page) return NextResponse.json({ error: page.error }, { status: 400 });
  const resolved = await queryHistoryFilters(params, page);
  if ('error' in resolved) return NextResponse.json({ error: resolved.error }, { status: 400 });

  try {
    await recordAuditEvent({
      orgId: admin.orgId,
      actorEmail: admin.email,
      action: 'query_history.export',
      metadata: {
        user: resolved.userEmail ?? null,
        purpose: resolved.filters.purpose ?? null,
        connection: resolved.filters.connectionId ?? null,
        from: page.from?.toISOString() ?? null,
        to: page.to?.toISOString() ?? null,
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
    fetchPage: async (limit, cursor) =>
      resolved.noMatch ? { items: [], nextCursor: null } : runWithOrg(admin.orgId, () => listWarehouseQueries(admin.orgId, resolved.filters, { limit, cursor })),
  });
  return csvResponse(stream, 'query-history');
}
