import { NextRequest, NextResponse } from 'next/server';
import { getAuthenticatedUser } from '@/lib/db/helpers';
import { resolveOrgId } from '@/lib/orgs/context';
import { loadOwnOrgPaper } from '@/lib/paper/access';
import { appendUpdate, MAX_UPDATE_BYTES, PaperTooLargeError } from '@/lib/paper/sync';
import { PaperStructureError } from '@/lib/paper/structure';
import { syncBytes } from '@/lib/paper/sync-rate';
import { refusedAttribute } from '@/lib/paper/update-attrs';
import { readCapped } from '@/lib/read-capped';

const CLIENT_ID_RE = /^[\w:-]{1,80}$/;

/**
 * POST /api/papers/[id]/sync?clientId=…: one Yjs update from an editor, as
 * the raw request body (application/octet-stream). Stored, then announced to
 * every open stream. Editors only.
 */
export async function POST(request: NextRequest, { params }: { params: Promise<{ id: string }> }) {
  const { id } = await params;
  const user = await getAuthenticatedUser();
  if (!user) return NextResponse.json({ error: 'Unauthorized' }, { status: 401 });
  const orgId = await resolveOrgId(user);
  const clientId = new URL(request.url).searchParams.get('clientId') ?? '';
  if (!CLIENT_ID_RE.test(clientId)) return NextResponse.json({ error: 'clientId required' }, { status: 400 });
  const loaded = await loadOwnOrgPaper(id, user, orgId);
  if (!loaded) return NextResponse.json({ error: 'Paper not found' }, { status: 404 });
  if (!loaded.access.canEdit) return NextResponse.json({ error: 'You can view this paper but not edit it' }, { status: 403 });

  const body = await readCapped(request, MAX_UPDATE_BYTES);
  if (!body) return NextResponse.json({ error: 'Update too large' }, { status: 413 });
  const update = new Uint8Array(body);
  if (update.length === 0) return NextResponse.json({ error: 'Empty update' }, { status: 400 });
  // The provider keeps the batch and retries after Retry-After.
  const wait = syncBytes.take(user.id, update.length);
  if (wait > 0) return NextResponse.json({ error: 'Too many edits at once' }, { status: 429, headers: { 'Retry-After': String(Math.ceil(wait / 1000)) } });
  let refused: string | null;
  try {
    // Refuse what Yjs can't read, or what the editor can't draw, so one bad client can't break the document for everyone.
    refused = refusedAttribute(update);
  } catch {
    return NextResponse.json({ error: 'Not a Yjs update' }, { status: 400 });
  }
  if (refused) return NextResponse.json({ error: `Refused: ${refused}` }, { status: 400 });
  try {
    const seq = await appendUpdate({ paperId: id, orgId, update, clientId, userId: user.id });
    return NextResponse.json({ seq });
  } catch (err) {
    // 413 is final for the provider: it keeps the batch and shows "Not saved".
    if (err instanceof PaperTooLargeError || err instanceof PaperStructureError) return NextResponse.json({ error: err.message }, { status: 413 });
    throw err;
  }
}
