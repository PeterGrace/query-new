import { db } from '@/lib/db';
import { decks, deckShares } from '@/lib/db/schema';
import { and, eq } from 'drizzle-orm';
import type { DeckVisibility } from './types';
import { decideDeckAccess, type DeckRole } from './access-core';

export { canView, canEdit, canManage, type DeckRole } from './access-core';

/** A deck in another org is 'none', like a missing one. */
export async function resolveDeckAccess(deckId: string, userId: string | null, orgId: string): Promise<DeckRole> {
  const [deck] = await db
    .select({ ownerId: decks.userId, visibility: decks.visibility })
    .from(decks)
    .where(and(eq(decks.id, deckId), eq(decks.orgId, orgId)));
  if (!deck) return 'none';

  let shareRole: 'viewer' | 'editor' | null = null;
  if (userId) {
    const [share] = await db
      .select({ role: deckShares.role })
      .from(deckShares)
      .where(and(eq(deckShares.deckId, deckId), eq(deckShares.userId, userId)));
    if (share?.role === 'viewer' || share?.role === 'editor') shareRole = share.role;
  }

  return decideDeckAccess({
    ownerId: deck.ownerId,
    visibility: deck.visibility as DeckVisibility,
    shareRole,
    userId,
  });
}
