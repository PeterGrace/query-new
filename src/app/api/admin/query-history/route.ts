import { NextRequest, NextResponse } from 'next/server';
import { requireAdmin } from '@/lib/auth/require-admin';
import { parseListParams } from '@/lib/keyset';
import { listWarehouseQueries } from '@/lib/warehouse/query-log';
import { queryHistoryFilters } from './filters';

/**
 * Settings → Admin → Query history: the warehouse queries run in the admin's
 * org, newest first, with their full SQL (admins only: it can quote customer
 * data). Query: user (email), purpose, connection (id), from / to (ISO, to exclusive), limit,
 * cursor (the previous page's nextCursor). Another org's rows never match.
 */
export async function GET(request: NextRequest) {
  const admin = await requireAdmin();
  if (admin instanceof NextResponse) return admin;

  const params = request.nextUrl.searchParams;
  const page = parseListParams(params);
  if ('error' in page) return NextResponse.json({ error: page.error }, { status: 400 });

  const resolved = await queryHistoryFilters(params, page);
  if ('error' in resolved) return NextResponse.json({ error: resolved.error }, { status: 400 });
  if (resolved.noMatch) return NextResponse.json({ items: [], nextCursor: null });

  const result = await listWarehouseQueries(admin.orgId, resolved.filters, page);
  return NextResponse.json(result);
}
