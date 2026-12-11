import { z } from 'zod';
import type { SlideConfig } from './types';
import { storedChartSeriesSpecSchema } from '@/lib/charts/series';

export const RENDER_CAPS = {
  titleHeadline: 120, bulletsMax: 6, bulletLen: 160, tableRowsMax: 8,
  kpiStatsMax: 4, quoteLen: 400, sectionLabel: 80, chartPointsMax: 500,
} as const;

const hex = z.string().regex(/^#(?:[0-9a-fA-F]{3}|[0-9a-fA-F]{6})$/, 'must be a hex color');
const v1 = z.literal(1);

const chartConfigSchema = z.object({
  type: z.enum(['line', 'bar', 'pie', 'scatter', 'area']),
  data: z.array(z.record(z.string(), z.union([z.string(), z.number(), z.null()]))).min(1).max(RENDER_CAPS.chartPointsMax),
  xAxis: z.string(),
  yAxis: z.union([z.string(), z.array(z.string())]),
  title: z.string().optional(),
  colors: z.array(z.string()).optional(),
  stacked: z.boolean().optional(),
  // Stored slides can carry null for an absent field, as paper payloads do.
  series: z.array(storedChartSeriesSpecSchema).nullish(),
});

function twoCol() {
  return z.object({ heading: z.string(), body: z.string(), sentiment: z.enum(['up', 'down', 'neutral']) });
}

export const slideConfigSchema = z.discriminatedUnion('type', [
  z.object({ schema_version: v1, type: z.literal('title'), headline: z.string().max(RENDER_CAPS.titleHeadline), subtitle: z.string().optional(), scope: z.string().optional() }),
  z.object({ schema_version: v1, type: z.literal('kpi_row'), stats: z.array(z.object({ value: z.string(), label: z.string() })).min(2).max(RENDER_CAPS.kpiStatsMax) }),
  z.object({ schema_version: v1, type: z.literal('bridge'), terms: z.array(z.object({ value: z.string(), label: z.string() })).min(2), operators: z.array(z.string()) })
    .refine((c) => c.operators.length === c.terms.length - 1, { message: 'operators must be terms-1' }),
  z.object({ schema_version: v1, type: z.literal('table'), columns: z.array(z.object({ key: z.string(), label: z.string(), numeric: z.boolean().optional() })).min(1), rows: z.array(z.record(z.string(), z.union([z.string(), z.number()]))).max(RENDER_CAPS.tableRowsMax) }),
  z.object({ schema_version: v1, type: z.literal('two_column'), columns: z.tuple([twoCol(), twoCol()]) }),
  z.object({ schema_version: v1, type: z.literal('chart'), chart: chartConfigSchema }),
  z.object({ schema_version: v1, type: z.literal('bullets'), points: z.array(z.string().max(RENDER_CAPS.bulletLen)).min(1).max(RENDER_CAPS.bulletsMax) }),
  z.object({ schema_version: v1, type: z.literal('quote'), text: z.string().max(RENDER_CAPS.quoteLen), attribution: z.string().optional() }),
  z.object({ schema_version: v1, type: z.literal('section'), label: z.string().max(RENDER_CAPS.sectionLabel) }),
  z.object({ schema_version: v1, type: z.literal('image'), assetId: z.string().uuid(), caption: z.string().optional() }),
]);

export const deckThemeSchema = z.object({
  colors: z.object({ ink: hex, muted: hex, faint: hex, accent: hex, warm: hex, rule: hex, background: hex }),
  fontStack: z.enum(['sans', 'serif', 'mono']),
  logo: z.object({ mediaType: z.enum(['image/png', 'image/jpeg']), base64: z.string().max(40_000) }).optional(),
  footerText: z.string().max(120).optional(),
});

// Same cap as paper titles (PAPER_TITLE_MAX) and plan step titles; it goes into sessions.title and decks.title.
export const DECK_TITLE_MAX = 200;

// A deck title as POST and PATCH /api/decks store it (as sent): a blank one would leave the deck nameless in lists.
export function parseDeckTitle(raw: unknown): { ok: true; title: string } | { ok: false; error: string } {
  if (typeof raw !== 'string' || !raw.trim()) return { ok: false, error: 'title must be a non-empty string' };
  if (raw.length > DECK_TITLE_MAX) return { ok: false, error: `title must be at most ${DECK_TITLE_MAX} characters` };
  return { ok: true, title: raw };
}

export const DECK_SUBTITLE_MAX = 300;

// slice() cuts at a UTF-16 unit, so capping can split a surrogate pair and leave a lone high surrogate at the end
// (an invalid, '\uFFFD'-rendering string). Drop that trailing orphan so the stored value stays well-formed.
export function truncateUnits(raw: string, max: number): string {
  if (raw.length <= max) return raw;
  const cut = raw.slice(0, max);
  const last = cut.charCodeAt(cut.length - 1);
  return last >= 0xd800 && last <= 0xdbff ? cut.slice(0, -1) : cut;
}

// For writers that copy a stored title (duplicate, version restore) instead of taking one from a request: a deck or
// snapshot saved before the caps may hold a blank or over-long one, and refusing it would block the copy or restore.
export function storableDeckTitle(raw: unknown): string {
  if (typeof raw !== 'string') return 'Untitled deck';
  // Cut before the blank check: whitespace past the cap must not stand in for the title.
  const cut = truncateUnits(raw, DECK_TITLE_MAX);
  return cut.trim() ? cut : 'Untitled deck';
}

export function storableDeckSubtitle(raw: unknown): string | null {
  return typeof raw === 'string' ? truncateUnits(raw, DECK_SUBTITLE_MAX) : null;
}

// Read-time guard. v1 is the only schema version today; when a v2 lands, add a migration branch
// here that upconverts before parsing. Callers that get ok:false render a placeholder (Phase 3).
export function parseSlideConfig(raw: unknown):
  | { ok: true; config: SlideConfig }
  | { ok: false; error: string } {
  const r = slideConfigSchema.safeParse(raw);
  if (r.success) return { ok: true, config: r.data as SlideConfig };
  return { ok: false, error: r.error.issues.map((i) => i.message).join('; ') };
}
