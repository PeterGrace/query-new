import { NextRequest, NextResponse } from 'next/server';
import { getAuthenticatedUser } from '@/lib/db/helpers';
import { resolveOrgId } from '@/lib/orgs/context';
import { mentionSuggestions } from '@/lib/comments/mentionable';
import { commentSessionId } from '@/lib/comments/target';
import { loadPaperAccess } from '@/lib/paper/access';
import { canViewCommentTarget } from '@/lib/sessions/comment-target';

/**
 * GET ?paperId= | ?artifactId= | ?messageId= [&shareId=] &q=: the people the
 * caller can @mention in a comment there (mentionSuggestions), for the comment
 * box's @ list. Only for someone who may comment there.
 */
export async function GET(request: NextRequest) {
  const user = await getAuthenticatedUser();
  if (!user) return NextResponse.json({ error: 'Unauthorized' }, { status: 401 });
  const orgId = await resolveOrgId(user);

  const params = request.nextUrl.searchParams;
  const paperId = params.get('paperId');
  const artifactId = params.get('artifactId');
  const messageId = params.get('messageId');
  const query = params.get('q') ?? '';

  if (paperId) {
    const loaded = await loadPaperAccess(paperId, user, orgId);
    if (!loaded || loaded.foreign || !loaded.access.canComment) return NextResponse.json({ error: 'Not found' }, { status: 404 });
  } else if (artifactId || messageId) {
    if (!(await canViewCommentTarget({ artifactId, messageId, shareId: params.get('shareId') }, user.id, orgId))) {
      return NextResponse.json({ error: 'Not found' }, { status: 404 });
    }
  } else {
    return NextResponse.json({ error: 'paperId, artifactId or messageId is required' }, { status: 400 });
  }

  const sessionId = await commentSessionId({ artifactId, messageId, paperId });
  if (!sessionId) return NextResponse.json({ people: [] });
  return NextResponse.json({ people: await mentionSuggestions({ sessionId, orgId, userId: user.id, query }) });
}
