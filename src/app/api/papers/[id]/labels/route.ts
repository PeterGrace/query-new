import { NextRequest, NextResponse } from 'next/server';
import { and, eq } from 'drizzle-orm';
import { db } from '@/lib/db';
import { paperLabels } from '@/lib/db/schema';
import { getAuthenticatedUser } from '@/lib/db/helpers';
import { resolveOrgId } from '@/lib/orgs/context';
import { getPaperLabels, parseLabelFilter } from '@/lib/labels/queries';
import { checkLabelLimit, resolveLabelForAttach } from '@/lib/labels/attach';
import { loadOwnOrgPaper, type LoadedPaper } from '@/lib/paper/access';
import { notifyPaper } from '@/lib/paper/sync';

type Params = { params: Promise<{ id: string }> };

// Labels on a paper: anyone who may edit it changes them, as on a conversation.
// Only readers in the paper's org see them: labels name their owners, so a
// public-link reader from outside gets the same 404 as a missing paper.

/** GET /api/papers/[id]/labels: the paper's labels, for whoever may view it in its org. */
export async function GET(_request: NextRequest, { params }: Params) {
  const user = await getAuthenticatedUser();
  if (!user) return NextResponse.json({ error: 'Unauthorized' }, { status: 401 });
  const { id } = await params;
  const orgId = await resolveOrgId(user);
  const loaded = await loadOwnOrgPaper(id, user, orgId);
  if (!loaded) return NextResponse.json({ error: 'Paper not found' }, { status: 404 });
  return NextResponse.json({ labels: await getPaperLabels(loaded.paper.id) });
}

async function loadForEdit(id: string, user: { id: string }, orgId: string): Promise<{ response: NextResponse } | { loaded: LoadedPaper }> {
  const loaded = await loadOwnOrgPaper(id, user, orgId);
  if (!loaded) return { response: NextResponse.json({ error: 'Paper not found' }, { status: 404 }) };
  if (!loaded.access.canEdit) {
    return { response: NextResponse.json({ error: 'Only people who can edit this paper can change its labels.' }, { status: 403 }) };
  }
  return { loaded };
}

/**
 * POST /api/papers/[id]/labels: attach a label, by `{ labelId }` or by
 * `{ name, description?, color? }` to create-and-attach in one call.
 */
export async function POST(request: NextRequest, { params }: Params) {
  const user = await getAuthenticatedUser();
  if (!user) return NextResponse.json({ error: 'Unauthorized' }, { status: 401 });
  const { id } = await params;
  const orgId = await resolveOrgId(user);
  const target = await loadForEdit(id, user, orgId);
  if ('response' in target) return target.response;
  const paperId = target.loaded.paper.id;

  let body: unknown;
  try {
    body = await request.json();
  } catch {
    return NextResponse.json({ error: 'Invalid JSON body' }, { status: 400 });
  }

  // The org the edit check ran in, not a second lookup a switch could change.
  const resolved = await resolveLabelForAttach(body, user, orgId);
  if ('response' in resolved) return resolved.response;

  const limitError = checkLabelLimit(await getPaperLabels(paperId), resolved.label.id, 'paper');
  if (limitError) return limitError;

  await db.insert(paperLabels).values({ paperId, labelId: resolved.label.id, createdBy: user.id }).onConflictDoNothing();
  // Open tabs re-read the paper's metadata, labels included.
  await notifyPaper({ paperId, kind: 'meta' });
  return NextResponse.json({ labels: await getPaperLabels(paperId) }, { status: 201 });
}

/** DELETE /api/papers/[id]/labels?labelId=...: detach a label. */
export async function DELETE(request: NextRequest, { params }: Params) {
  const user = await getAuthenticatedUser();
  if (!user) return NextResponse.json({ error: 'Unauthorized' }, { status: 401 });
  const { id } = await params;
  const orgId = await resolveOrgId(user);
  const target = await loadForEdit(id, user, orgId);
  if ('response' in target) return target.response;
  const paperId = target.loaded.paper.id;

  // A malformed id would be a Postgres error, not a missing label.
  const [labelId] = parseLabelFilter(new URL(request.url).searchParams.get('labelId'));
  if (!labelId) return NextResponse.json({ error: 'labelId is required' }, { status: 400 });

  await db.delete(paperLabels).where(and(eq(paperLabels.paperId, paperId), eq(paperLabels.labelId, labelId)));
  await notifyPaper({ paperId, kind: 'meta' });
  return NextResponse.json({ labels: await getPaperLabels(paperId) });
}
