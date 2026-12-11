import { NextRequest, NextResponse } from 'next/server';
import { getAuthenticatedUser } from '@/lib/db/helpers';
import { resolveOrgId } from '@/lib/orgs/context';
import { loadOwnOrgPaper } from '@/lib/paper/access';
import { getPaperComment, setThreadResolved } from '@/lib/paper/comments';

type Params = { params: Promise<{ id: string; commentId: string }> };

/** Its author or an editor resolves a thread (as canResolveThread decides for chat comments). */
async function handle(params: Params['params'], resolved: boolean) {
  const { id, commentId } = await params;
  const user = await getAuthenticatedUser();
  if (!user) return NextResponse.json({ error: 'Unauthorized' }, { status: 401 });
  const orgId = await resolveOrgId(user);
  const loaded = await loadOwnOrgPaper(id, user, orgId);
  if (!loaded?.access.canComment) return NextResponse.json({ error: 'Not found' }, { status: 404 });
  const comment = await getPaperComment(id, commentId);
  if (!comment || comment.parentId) return NextResponse.json({ error: 'Not found' }, { status: 404 });
  if (comment.userId !== user.id && !loaded.access.canEdit) return NextResponse.json({ error: 'Forbidden' }, { status: 403 });
  await setThreadResolved(id, commentId, user.id, resolved);
  return NextResponse.json({ success: true });
}

export async function POST(_request: NextRequest, { params }: Params) {
  return handle(params, true);
}

export async function DELETE(_request: NextRequest, { params }: Params) {
  return handle(params, false);
}
