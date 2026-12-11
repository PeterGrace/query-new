import { NextRequest, NextResponse } from 'next/server';
import { getAuthenticatedUser } from '@/lib/db/helpers';
import { resolveOrgId } from '@/lib/orgs/context';
import { loadOwnOrgPaper } from '@/lib/paper/access';
import { notifyPaper } from '@/lib/paper/sync';
import { withSender } from '@/lib/paper/awareness-sender';

/** Base64 of one client's awareness update: its cursor and name, far below NOTIFY's 8000 bytes. */
const MAX_AWARENESS_CHARS = 6000;

/**
 * POST /api/papers/[id]/awareness { clientId, update }: a client's cursor and
 * selection, relayed to every stream and never stored, under the signed-in
 * user's id and email whatever the update says, for the one awareness client
 * the update holds, once the first user to send it. Anyone who can comment (so
 * viewers show up as present too).
 */
export async function POST(request: NextRequest, { params }: { params: Promise<{ id: string }> }) {
  const { id } = await params;
  const user = await getAuthenticatedUser();
  if (!user) return NextResponse.json({ error: 'Unauthorized' }, { status: 401 });
  const orgId = await resolveOrgId(user);
  const body = (await request.json().catch(() => null)) as { clientId?: unknown; update?: unknown } | null;
  if (typeof body?.clientId !== 'string' || typeof body.update !== 'string' || body.update.length > MAX_AWARENESS_CHARS || !/^[A-Za-z0-9+/=]*$/.test(body.update)) {
    return NextResponse.json({ error: 'Expected { clientId, update }' }, { status: 400 });
  }
  const loaded = await loadOwnOrgPaper(id, user, orgId);
  if (!loaded?.access.canComment) return NextResponse.json({ error: 'Paper not found' }, { status: 404 });
  const relayed = withSender(Buffer.from(body.update, 'base64'), { id: user.id, email: user.email }, id);
  const awareness = relayed && Buffer.from(relayed).toString('base64');
  if (!awareness || awareness.length > MAX_AWARENESS_CHARS) return NextResponse.json({ error: 'Expected { clientId, update }' }, { status: 400 });
  await notifyPaper({ paperId: id, kind: 'awareness', clientId: body.clientId.slice(0, 80), awareness });
  return NextResponse.json({ ok: true });
}
