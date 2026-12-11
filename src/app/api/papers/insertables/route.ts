import { NextRequest, NextResponse } from 'next/server';
import { and, desc, eq, inArray, or } from 'drizzle-orm';
import { db } from '@/lib/db';
import { artifacts, dashboards, dashboardWidgets, papers, sessionMembers, sessions } from '@/lib/db/schema';
import { getAuthenticatedUser } from '@/lib/db/helpers';
import { resolveOrgId } from '@/lib/orgs/context';
import type { ChartConfig, TableData } from '@/types';
import type { DataBlockKind, Insertable, PaperTableResult } from '@/lib/paper/types';

function tableResult(table: TableData): PaperTableResult {
  const rows = (table.rows ?? []) as Record<string, unknown>[];
  return { columns: table.columns ?? Object.keys(rows[0] ?? {}), rows: rows.slice(0, 200), rowCount: rows.length, ...(rows.length > 200 && { truncated: true }) };
}

/**
 * GET /api/papers/insertables?q=: charts and tables the user already made, to
 * copy into a paper: the newest from their chats (owned or joined) and from
 * their dashboards. A copy: the paper keeps working if the original goes.
 */
export async function GET(request: NextRequest) {
  const user = await getAuthenticatedUser();
  if (!user) return NextResponse.json({ error: 'Unauthorized' }, { status: 401 });
  const orgId = await resolveOrgId(user);
  const q = new URL(request.url).searchParams.get('q')?.trim().toLowerCase() ?? '';

  const memberSessions = db.select({ id: sessionMembers.sessionId }).from(sessionMembers).where(eq(sessionMembers.userId, user.id));
  const paperSessions = db.select({ id: papers.sessionId }).from(papers).where(eq(papers.orgId, orgId));
  const chatRows = await db
    .select({ a: artifacts, sessionTitle: sessions.title, sessionId: sessions.id })
    .from(artifacts)
    .innerJoin(sessions, eq(sessions.id, artifacts.sessionId))
    .where(
      and(
        eq(sessions.orgId, orgId),
        or(eq(sessions.userId, user.id), inArray(sessions.id, memberSessions)),
        inArray(artifacts.type, ['chart', 'table', 'block']),
      ),
    )
    .orderBy(desc(artifacts.createdAt))
    .limit(80);

  const paperSessionIds = new Set((await paperSessions).map((r) => r.id));
  const items: Insertable[] = [];
  for (const { a, sessionTitle, sessionId } of chatRows) {
    if (paperSessionIds.has(sessionId)) continue;
    const kind: DataBlockKind = a.type === 'chart' ? 'chart' : a.type === 'block' ? 'story' : 'table';
    items.push({
      source: 'chat',
      id: a.id,
      title: a.title ?? (a.data as { title?: string }).title ?? (kind === 'table' ? 'Table' : 'Chart'),
      from: sessionTitle ?? 'Untitled conversation',
      kind,
      payload: kind === 'table' ? tableResult(a.data as TableData) : a.data,
      sql: a.query,
      connectionId: a.connectionId,
      created_at: a.createdAt?.toISOString() ?? '',
    });
  }

  const widgetRows = await db
    .select({ w: dashboardWidgets, dashboardTitle: dashboards.title })
    .from(dashboardWidgets)
    .innerJoin(dashboards, eq(dashboards.id, dashboardWidgets.dashboardId))
    .where(and(eq(dashboards.orgId, orgId), or(eq(dashboards.userId, user.id), eq(dashboards.editAccess, 'org')), inArray(dashboardWidgets.type, ['chart', 'table'])))
    .orderBy(desc(dashboardWidgets.updatedAt))
    .limit(80);
  for (const { w, dashboardTitle } of widgetRows) {
    const kind: DataBlockKind = w.type === 'chart' ? 'chart' : 'table';
    items.push({
      source: 'dashboard',
      id: w.id,
      title: w.title ?? (w.config as ChartConfig).title ?? 'Widget',
      from: dashboardTitle,
      kind,
      payload: kind === 'table' ? tableResult(w.config as TableData) : w.config,
      sql: w.dataSource ? null : w.query,
      connectionId: w.connectionId,
      created_at: w.updatedAt?.toISOString() ?? '',
    });
  }

  const filtered = q ? items.filter((i) => i.title.toLowerCase().includes(q) || i.from.toLowerCase().includes(q)) : items;
  return NextResponse.json({ items: filtered.slice(0, 100) });
}
