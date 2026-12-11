import { NextRequest, NextResponse } from 'next/server';
import { getAuthenticatedUser } from '@/lib/db/helpers';
import { resolveOrgId } from '@/lib/orgs/context';
import { recordUserAuditEvent } from '@/lib/audit';
import { createPaperFromSession, listSessionTurns } from '@/lib/paper/from-session';
import { isUuid } from '@/lib/paper/ids';
import { PaperTooLargeError } from '@/lib/paper/sync';
import { getTrustedRequestAppUrlFrom } from '@/lib/request-url';

type RouteParams = { params: Promise<{ id: string }> };

const STATUS = { not_found: 404, empty: 422, too_long: 413 } as const;

/** What a focus note may hold: a line or two, not a second prompt. */
const MAX_FOCUS = 500;
const MAX_TURNS = 1000;

/**
 * GET /api/sessions/[id]/paper: the caller's own conversation's questions,
 * each with its id and chart count, to pick which go in a paper.
 */
export async function GET(_request: NextRequest, { params }: RouteParams) {
  const user = await getAuthenticatedUser();
  if (!user) return NextResponse.json({ error: 'Unauthorized' }, { status: 401 });
  const orgId = await resolveOrgId(user);
  const { id: sessionId } = await params;
  if (!isUuid(sessionId)) return NextResponse.json({ error: 'Not found' }, { status: 404 });
  const result = await listSessionTurns({ sessionId, userId: user.id, orgId });
  if (!result.ok) return NextResponse.json({ error: result.error }, { status: STATUS[result.reason] });
  return NextResponse.json({ turns: result.turns });
}

/**
 * POST /api/sessions/[id]/paper { title?, turns?, focus? }: a private paper
 * from the caller's own conversation, its picked questions (`turns`, ids from
 * GET; default all): their charts and story blocks with their SQL so readers
 * can refresh them, and query drafting the text in the paper's chat, steered
 * by `focus`. Returns the paper's id and path, and the draft's run id.
 */
export async function POST(request: NextRequest, { params }: RouteParams) {
  const user = await getAuthenticatedUser();
  if (!user) return NextResponse.json({ error: 'Unauthorized' }, { status: 401 });
  const orgId = await resolveOrgId(user);
  const { id: sessionId } = await params;
  if (!isUuid(sessionId)) return NextResponse.json({ error: 'Not found' }, { status: 404 });
  const body = (await request.json().catch(() => ({}))) as { title?: unknown; turns?: unknown; focus?: unknown };
  const turns = body.turns;
  if (turns !== undefined && !(Array.isArray(turns) && turns.length <= MAX_TURNS && turns.every((t) => typeof t === 'string' && isUuid(t)))) {
    return NextResponse.json({ error: 'turns must be a list of question ids.' }, { status: 400 });
  }
  if (body.focus !== undefined && !(typeof body.focus === 'string' && body.focus.length <= MAX_FOCUS)) {
    return NextResponse.json({ error: `focus must be text of at most ${MAX_FOCUS} characters.` }, { status: 400 });
  }

  let result;
  try {
    result = await createPaperFromSession({
      sessionId,
      userId: user.id,
      orgId,
      email: user.email,
      title: typeof body.title === 'string' ? body.title : undefined,
      appUrl: getTrustedRequestAppUrlFrom(request),
      ...(turns !== undefined && { turns: turns as string[] }),
      draft: { ...(typeof body.focus === 'string' && body.focus.trim() && { focus: body.focus }) },
    });
  } catch (err) {
    if (err instanceof PaperTooLargeError) return NextResponse.json({ error: err.message }, { status: 413 });
    throw err;
  }
  if (!result.ok) return NextResponse.json({ error: result.error }, { status: STATUS[result.reason] });

  await recordUserAuditEvent(user, {
    orgId,
    action: 'paper.create',
    target: result.paper.id,
    metadata: { via: 'chat', viewAccess: result.paper.viewAccess, fromSessionId: sessionId, sessionBlocks: result.blocks },
  });
  return NextResponse.json(
    {
      id: result.paper.id,
      title: result.paper.title,
      url: `/paper/${result.paper.id}`,
      blocks: result.blocks,
      refreshable: result.refreshable,
      snapshotOnly: result.snapshotOnly,
      warnings: result.warnings,
      draftRunId: result.draftRunId ?? null,
    },
    { status: 201 },
  );
}
