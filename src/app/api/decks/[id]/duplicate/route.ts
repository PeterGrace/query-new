import { NextRequest, NextResponse } from 'next/server';
import { getAuthenticatedUser } from '@/lib/db/helpers';
import { resolveOrgId } from '@/lib/orgs/context';
import { db } from '@/lib/db';
import { decks, deckSlides, deckAssets, sessions } from '@/lib/db/schema';
import { and, eq } from 'drizzle-orm';
import { resolveDeckAccess, canView, canEdit } from '@/lib/deck/access';
import { createDeckVersion, buildDeckSnapshot } from '@/lib/deck/version-manager';
import { parseSlideConfig, storableDeckSubtitle, storableDeckTitle } from '@/lib/deck/validation';

export async function POST(_req: NextRequest, { params }: { params: Promise<{ id: string }> }) {
  const { id } = await params;
  const user = await getAuthenticatedUser();
  if (!user) return NextResponse.json({ error: 'Unauthorized' }, { status: 401 });
  const orgId = await resolveOrgId(user);
  const role = await resolveDeckAccess(id, user.id, orgId);
  if (!canView(role)) return NextResponse.json({ error: 'Forbidden' }, { status: 403 });

  const [source] = await db.select().from(decks).where(and(eq(decks.id, id), eq(decks.orgId, orgId)));
  if (!source) return NextResponse.json({ error: 'Not found' }, { status: 404 });

  // Below-editor (viewer) duplicators get their copy's query (and its connection label) and speaker notes stripped.
  const sanitize = !canEdit(role);

  const created = await db.transaction(async (tx) => {
    const sourceAssets = await tx.select().from(deckAssets).where(eq(deckAssets.deckId, id));
    const sourceSlides = await tx.select().from(deckSlides).where(eq(deckSlides.deckId, id));

    // A viewer (sanitize) copy must not exceed the public DTO boundary: drop unparseable slides,
    // strip each config through the validator, and carry over only assets the kept slides reference —
    // so a duplicate can never surface what the GET DTO withholds (orphan assets, raw config extras).
    const keptSlides = sanitize
      ? sourceSlides.flatMap((s) => {
          const parsed = parseSlideConfig(s.config);
          return parsed.ok ? [{ ...s, config: parsed.config }] : [];
        })
      : sourceSlides;
    const referencedAssetIds = new Set<string>();
    for (const s of keptSlides) {
      if (s.assetId) referencedAssetIds.add(s.assetId);
      if (s.config.type === 'image') referencedAssetIds.add(s.config.assetId);
    }
    const keptAssets = sanitize ? sourceAssets.filter((a) => referencedAssetIds.has(a.id)) : sourceAssets;

    const title = storableDeckTitle(source.title);
    const [session] = await tx.insert(sessions).values({ userId: user.id, title, orgId }).returning();
    const [deck] = await tx.insert(decks).values({
      userId: user.id, sessionId: session.id,
      title, subtitle: storableDeckSubtitle(source.subtitle), theme: source.theme, approvedOutline: sanitize ? null : source.approvedOutline,
      visibility: 'private', sourceSessionId: null, sourceSnapshot: null, thumbnail: null,
      certifiedBy: null, certifiedAt: null, orgId,
    }).returning();

    const assetIdMap = new Map<string, string>();
    if (keptAssets.length) {
      const newAssets = keptAssets.map((a) => {
        const newId = crypto.randomUUID();
        assetIdMap.set(a.id, newId);
        return { id: newId, deckId: deck.id, mediaType: a.mediaType, data: a.data, caption: a.caption, altText: a.altText, sourceNote: sanitize ? null : a.sourceNote };
      });
      await tx.insert(deckAssets).values(newAssets);
    }

    if (keptSlides.length) {
      const newSlides = keptSlides.map((s) => {
        const newAssetId = s.assetId ? (assetIdMap.get(s.assetId) ?? null) : null;
        const config = s.config.type === 'image'
          ? { ...s.config, assetId: assetIdMap.get(s.config.assetId) ?? s.config.assetId }
          : s.config;
        return {
          id: crypto.randomUUID(), deckId: deck.id, sortOrder: s.sortOrder, type: s.type, config,
          kicker: s.kicker, speakerNotes: sanitize ? '' : s.speakerNotes, sourceLabel: s.sourceLabel,
          query: sanitize ? null : s.query, connectionLabel: sanitize ? null : s.connectionLabel, assetId: newAssetId,
        };
      });
      await tx.insert(deckSlides).values(newSlides);
    }

    // Build the baseline snapshot THROUGH the tx (global db can't see the uncommitted deck).
    const snapshot = await buildDeckSnapshot(deck.id, orgId, tx);
    if (!snapshot) throw new Error('deck duplicate: baseline snapshot build failed');
    const baselineId = await createDeckVersion({ deckId: deck.id, orgId, authorKind: 'baseline', authorUserId: user.id, changeSummary: 'Duplicated deck', snapshot, tx });
    if (!baselineId) throw new Error('deck duplicate: baseline version write failed');

    return deck;
  });

  return NextResponse.json({ id: created.id, title: created.title, session_id: created.sessionId }, { status: 201 });
}
