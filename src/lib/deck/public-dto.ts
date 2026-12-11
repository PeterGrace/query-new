import type { decks, deckSlides, deckAssets } from '@/lib/db/schema';
import type { DeckTheme, SlideConfig, SlideType } from './types';
import { parseSlideConfig, deckThemeSchema } from './validation';

export interface PublicDeckSlide { type: SlideType; config: SlideConfig; kicker: string | null; source_label: string | null; sort_order: number; }
export interface PublicDeckAsset { id: string; media_type: string; data: string; caption: string | null; alt_text: string | null; }
export interface PublicDeckDTO { title: string; subtitle: string | null; theme: DeckTheme | null; slides: PublicDeckSlide[]; assets: PublicDeckAsset[]; }

/** The ONLY serialization allowed on the unauthenticated public surface. Whitelist; snake_case; referenced assets only; defensively validated. */
export function toPublicDeckDTO(
  deck: typeof decks.$inferSelect,
  slides: (typeof deckSlides.$inferSelect)[],
  assets: (typeof deckAssets.$inferSelect)[],
): PublicDeckDTO {
  const sorted = [...slides].sort((a, b) => a.sortOrder - b.sortOrder || (a.id < b.id ? -1 : 1));

  const outSlides: PublicDeckSlide[] = [];
  const usedAssetIds = new Set<string>();
  for (const s of sorted) {
    const parsed = parseSlideConfig(s.config);
    if (!parsed.ok) continue; // drop unrenderable/old configs from the public surface
    if (s.assetId) usedAssetIds.add(s.assetId);
    if (parsed.config.type === 'image') usedAssetIds.add(parsed.config.assetId);
    outSlides.push({ type: parsed.config.type, config: parsed.config, kicker: s.kicker, source_label: s.sourceLabel, sort_order: s.sortOrder });
  }

  const themeParsed = deck.theme ? deckThemeSchema.safeParse(deck.theme) : null;
  const theme = themeParsed?.success ? (themeParsed.data as DeckTheme) : null;

  return {
    title: deck.title,
    subtitle: deck.subtitle,
    theme,
    slides: outSlides,
    assets: assets
      .filter((a) => usedAssetIds.has(a.id))
      .map((a) => ({ id: a.id, media_type: a.mediaType, data: a.data, caption: a.caption, alt_text: a.altText })),
  };
}
