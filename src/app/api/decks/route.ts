import { NextRequest, NextResponse } from 'next/server';
import { getAuthenticatedUser } from '@/lib/db/helpers';
import { resolveOrgId } from '@/lib/orgs/context';
import { db } from '@/lib/db';
import { decks, deckShares, sessions } from '@/lib/db/schema';
import { and, desc, eq, or, inArray } from 'drizzle-orm';
import { createDeckVersion, buildDeckSnapshot } from '@/lib/deck/version-manager';
import { isUuid } from '@/lib/paper/ids';
import { getSessionAccess } from '@/lib/sessions/access';
import { parseDeckTitle } from '@/lib/deck/validation';

export async function GET() {
  const user = await getAuthenticatedUser();
  if (!user) return NextResponse.json({ error: 'Unauthorized' }, { status: 401 });
  const orgId = await resolveOrgId(user);

  const shared = await db.select({ deckId: deckShares.deckId }).from(deckShares).where(eq(deckShares.userId, user.id));
  const sharedIds = shared.map((s) => s.deckId);

  const conditions = [eq(decks.userId, user.id), eq(decks.visibility, 'org')];
  if (sharedIds.length) conditions.push(inArray(decks.id, sharedIds));

  const rows = await db.select().from(decks).where(and(eq(decks.orgId, orgId), or(...conditions))).orderBy(desc(decks.updatedAt));
  return NextResponse.json(rows.map((r) => ({
    id: r.id, title: r.title, subtitle: r.subtitle, visibility: r.visibility,
    thumbnail: r.thumbnail, updated_at: r.updatedAt?.toISOString() ?? '', is_owner: r.userId === user.id,
  })));
}

export async function POST(request: NextRequest) {
  const user = await getAuthenticatedUser();
  if (!user) return NextResponse.json({ error: 'Unauthorized' }, { status: 401 });
  const orgId = await resolveOrgId(user);
  // No body (or unparseable JSON) still creates an 'Untitled deck'. A JSON null body threw in the destructuring and a
  // null title failed decks.title NOT NULL, both as 500s; a non-string title was stored as whatever text the driver made.
  const body: unknown = await request.json().catch(() => ({}));
  if (typeof body !== 'object' || body === null || Array.isArray(body)) {
    return NextResponse.json({ error: 'Body must be a JSON object' }, { status: 400 });
  }
  const { title: rawTitle = 'Untitled deck', sourceSessionId = null } = body as { title?: unknown; sourceSessionId?: unknown };
  const parsedTitle = parseDeckTitle(rawTitle);
  if (!parsedTitle.ok) return NextResponse.json({ error: parsedTitle.error }, { status: 400 });
  const { title } = parsedTitle;
  // The session the deck is made from: a session of this org the caller may read (getSessionAccess is org-scoped).
  // A non-uuid would fail the uuid cast as a 500; a missing and an unreadable session get the same answer, so the
  // 400 doesn't tell which ids exist.
  if (sourceSessionId !== null && (!isUuid(sourceSessionId) || !(await getSessionAccess(sourceSessionId, user.id, orgId))?.canView)) {
    return NextResponse.json({ error: 'sourceSessionId must be a session you can read' }, { status: 400 });
  }

  const deck = await db.transaction(async (tx) => {
    const [session] = await tx.insert(sessions).values({ userId: user.id, title, orgId }).returning();
    const [created] = await tx.insert(decks).values({ userId: user.id, sessionId: session.id, title, sourceSessionId, orgId }).returning();
    // Build the baseline snapshot THROUGH the tx (global db can't see the uncommitted deck); fail the whole create if it can't be written.
    const snapshot = await buildDeckSnapshot(created.id, orgId, tx);
    if (!snapshot) throw new Error('deck create: baseline snapshot build failed');
    const baselineId = await createDeckVersion({ deckId: created.id, orgId, authorKind: 'baseline', authorUserId: user.id, changeSummary: 'Initial deck', snapshot, tx });
    if (!baselineId) throw new Error('deck create: baseline version write failed');
    return created;
  });

  return NextResponse.json({ id: deck.id, title: deck.title, session_id: deck.sessionId }, { status: 201 });
}
