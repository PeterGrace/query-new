import { NextRequest, NextResponse } from 'next/server';
import { getAuthenticatedUser } from '@/lib/db/helpers';
import { resolveOrgId } from '@/lib/orgs/context';
import { recordUserAuditEvent } from '@/lib/audit';
import { createPaper, listPapers, ownerOf, toSummary } from '@/lib/paper/service';
import { paperTemplate } from '@/lib/paper/templates';
import { parseLabelFilter } from '@/lib/labels/queries';

/** GET /api/papers?q=&scope=all|mine|shared&labels=<id>,<id>: the papers the user can open in their org. */
export async function GET(request: NextRequest) {
  const user = await getAuthenticatedUser();
  if (!user) return NextResponse.json({ error: 'Unauthorized' }, { status: 401 });
  const orgId = await resolveOrgId(user);
  const url = new URL(request.url);
  const scope = url.searchParams.get('scope');
  const papers = await listPapers(user.id, orgId, {
    query: url.searchParams.get('q') ?? undefined,
    scope: scope === 'mine' || scope === 'shared' ? scope : 'all',
    labelIds: parseLabelFilter(url.searchParams.get('labels')),
  });
  return NextResponse.json({ papers });
}

/** POST /api/papers { title?, template? }: a new paper, owned by the caller. */
export async function POST(request: NextRequest) {
  const user = await getAuthenticatedUser();
  if (!user) return NextResponse.json({ error: 'Unauthorized' }, { status: 401 });
  const orgId = await resolveOrgId(user);
  const body = (await request.json().catch(() => ({}))) as { title?: unknown; template?: unknown };
  const template = typeof body.template === 'string' ? paperTemplate(body.template) : null;
  const paper = await createPaper({
    userId: user.id,
    orgId,
    title: typeof body.title === 'string' ? body.title : template?.title,
    markdown: template?.markdown,
  });
  await recordUserAuditEvent(user, { orgId, action: 'paper.create', target: paper.id });
  return NextResponse.json(toSummary(paper, await ownerOf(user.id), user.id), { status: 201 });
}
