import { NextRequest, NextResponse } from 'next/server';
import { listAuditEvents } from '@/lib/audit';
import { requireAdmin } from '@/lib/auth/require-admin';
import { parseListParams } from '@/lib/keyset';
import { auditEventFilters } from './filters';

/**
 * Settings → Admin → Audit log: the admin's org's audit events, newest first.
 * Query: actor (email), action, from / to (ISO, to exclusive), limit, cursor
 * (the previous page's nextCursor). Admin-only; another org's rows never match.
 */
export async function GET(request: NextRequest) {
  const admin = await requireAdmin();
  if (admin instanceof NextResponse) return admin;

  const params = request.nextUrl.searchParams;
  const page = parseListParams(params);
  if ('error' in page) return NextResponse.json({ error: page.error }, { status: 400 });

  const result = await listAuditEvents(admin.orgId, auditEventFilters(params, page), page);
  return NextResponse.json(result);
}
