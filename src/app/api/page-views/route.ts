import { NextRequest, NextResponse } from 'next/server';
import { getAuthenticatedUser } from '@/lib/db/helpers';
import { db } from '@/lib/db';
import { pageViews } from '@/lib/db/schema';
import { resolveOrgId } from '@/lib/orgs/context';

const UUID_RE = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;

function extractDashboardId(path: string): string | null {
  const match = path.match(/^\/dashboard\/([^/?#]+)/);
  if (!match) return null;
  return UUID_RE.test(match[1]) ? match[1] : null;
}

export async function POST(request: NextRequest) {
  const user = await getAuthenticatedUser();
  if (!user) {
    return new NextResponse(null, { status: 204 });
  }

  let body: { path?: string; referrer?: string; session_id?: string };
  try {
    body = await request.json();
  } catch {
    return new NextResponse(null, { status: 204 });
  }

  const visitedPath = body.path;
  if (!visitedPath || typeof visitedPath !== 'string') {
    return new NextResponse(null, { status: 204 });
  }

  await db.insert(pageViews).values({
    orgId: await resolveOrgId(user),
    userId: user.id,
    visitedPath,
    dashboardId: extractDashboardId(visitedPath),
    sessionId: typeof body.session_id === 'string' ? body.session_id : null,
    referrer: typeof body.referrer === 'string' ? body.referrer : null,
    userAgent: request.headers.get('user-agent'),
  });

  return new NextResponse(null, { status: 204 });
}
