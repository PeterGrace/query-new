import { createHash } from 'crypto';
import type { DeckSnapshot } from './types';

export const MAX_VERSIONS_PER_DECK = 50;

export function snapshotFromRows(
  deck: { title: string; subtitle: string | null; theme: unknown; approvedOutline: unknown; visibility: string },
  slides: Array<{ id: string; sortOrder: number; type: string; config: unknown; kicker: string | null; speakerNotes: string; sourceLabel: string | null; query: string | null; connectionLabel: string | null; assetId: string | null }>,
  assets: Array<{ id: string; mediaType: string; data: string; caption: string | null; altText: string | null; sourceNote: string | null }>,
): DeckSnapshot {
  return {
    schema_version: 1,
    deck: {
      title: deck.title, subtitle: deck.subtitle, theme: deck.theme as DeckSnapshot['deck']['theme'],
      approvedOutline: deck.approvedOutline as DeckSnapshot['deck']['approvedOutline'],
      visibility: deck.visibility as DeckSnapshot['deck']['visibility'],
    },
    slides: [...slides].sort((a, b) => a.sortOrder - b.sortOrder || (a.id < b.id ? -1 : 1)).map((s) => ({
      id: s.id, sort_order: s.sortOrder, type: s.type as DeckSnapshot['slides'][number]['type'],
      config: s.config as DeckSnapshot['slides'][number]['config'], kicker: s.kicker,
      speaker_notes: s.speakerNotes, source_label: s.sourceLabel, query: s.query,
      ...(s.connectionLabel != null ? { connection_label: s.connectionLabel } : {}), asset_id: s.assetId,
    })),
    assets: [...assets].sort((a, b) => (a.id < b.id ? -1 : 1)).map((a) => ({ id: a.id, media_type: a.mediaType, data: a.data, caption: a.caption, alt_text: a.altText, source_note: a.sourceNote })),
  };
}

// Recursively sort object keys so a code-built snapshot and a jsonb-reserialized one hash equally.
function canonical(v: unknown): unknown {
  if (Array.isArray(v)) return v.map(canonical);
  if (v && typeof v === 'object') {
    return Object.keys(v as Record<string, unknown>).sort().reduce((acc, k) => {
      acc[k] = canonical((v as Record<string, unknown>)[k]);
      return acc;
    }, {} as Record<string, unknown>);
  }
  return v;
}

/** Content hash over authored fields only (arrays already id-sorted by snapshotFromRows). Key-order stable. */
export function deckContentHash(s: DeckSnapshot): string {
  const { visibility: _visibility, ...deckForHash } = s.deck;
  return createHash('sha256').update(JSON.stringify(canonical({ deck: deckForHash, slides: s.slides, assets: s.assets }))).digest('hex');
}

interface PruneRow { id: string; versionNumber: number; createdAt: number | string | Date; }
interface PruneOpts { cap: number; baselineNumber: number; activeId: string | null; protectedIds?: string[]; }

/** Returns ids to delete. Keeps baseline + active + protected ALWAYS, plus the newest (cap - alwaysKeep) others. */
export function selectVersionsToPrune(rows: PruneRow[], opts: PruneOpts): string[] {
  const alwaysKeep = new Set<string>();
  for (const r of rows) if (r.versionNumber === opts.baselineNumber) alwaysKeep.add(r.id);
  if (opts.activeId) alwaysKeep.add(opts.activeId);
  for (const id of opts.protectedIds ?? []) alwaysKeep.add(id);

  const candidates = rows
    .filter((r) => !alwaysKeep.has(r.id))
    .sort((a, b) => (a.createdAt < b.createdAt ? 1 : -1)); // newest first

  const keepCandidates = Math.max(0, opts.cap - alwaysKeep.size);
  return candidates.slice(keepCandidates).map((r) => r.id);
}

export function computeDeckChangeSummary(before: DeckSnapshot | null, after: DeckSnapshot): string {
  const b = before?.slides.length ?? 0;
  const a = after.slides.length;
  const parts: string[] = [];
  if (a > b) parts.push(`${a - b} slide${a - b === 1 ? '' : 's'} added`);
  if (a < b) parts.push(`${b - a} slide${b - a === 1 ? '' : 's'} removed`);
  if (before && before.deck.title !== after.deck.title) parts.push('title changed');
  if (before && JSON.stringify(canonical(before.deck.theme)) !== JSON.stringify(canonical(after.deck.theme))) parts.push('theme changed');
  return parts.length ? parts.join(', ') : 'No visible changes';
}
