import type { ChartConfig } from '@/types';

// Story blocks: KPI tiles, tables, callouts and slides drawn under a chat
// reply alongside its charts, in the order the run made them. A codemode
// script builds them from full query results (render_block). They are UI
// only, like charts: the reply's text is unchanged, so MCP and Slack read the
// same writeup.

/**
 * `percent` values are in percent units: 31.2 means 31.2%, never 0.312.
 */
export type ValueFormat = 'number' | 'currency' | 'percent';

export interface KpiDelta {
  value: number;
  /** `percent`: relative change (-12.5 = down 12.5%). `points`: percentage points. `absolute`: the tile's own format. */
  unit: 'percent' | 'points' | 'absolute';
  /** What it is compared with, e.g. "vs Sep". */
  label?: string;
}

export interface KpiTile {
  label: string;
  value: number | string;
  format?: ValueFormat;
  delta?: KpiDelta;
  /** Which direction is good news; colours the delta. Default 'up'. */
  good?: 'up' | 'down' | 'neutral';
  /** The recent trend, oldest first. */
  sparkline?: number[];
}

export interface StoryColumn {
  key: string;
  label?: string;
  format?: ValueFormat | 'text';
  /** Draw an inline bar scaled to the column's largest absolute value. */
  bar?: boolean;
  /** Colour negatives red and positives green (deltas, growth rates). */
  diverging?: boolean;
}

export interface StoryTable {
  columns: StoryColumn[];
  rows: Record<string, unknown>[];
  /** Row indexes to emphasise. */
  highlightRows?: number[];
}

export type SlideVisual =
  | { type: 'chart'; chart: ChartConfig }
  | { type: 'kpis'; tiles: KpiTile[] }
  | { type: 'table'; table: StoryTable };

interface BlockBase {
  title?: string;
}

export type CalloutTone = 'insight' | 'caveat' | 'data_quality';

/**
 * A slide mirrors a deck slide (src/lib/deck/types.ts): kicker, action-title
 * headline, one visual, speaker-note style bullets beside it, and a source line.
 */
export type StoryBlock =
  | (BlockBase & { kind: 'kpis'; tiles: KpiTile[] })
  | (BlockBase & { kind: 'table'; table: StoryTable; caption?: string })
  | (BlockBase & { kind: 'callout'; tone: CalloutTone; body: string })
  | (BlockBase & {
      kind: 'slide';
      kicker?: string;
      headline: string;
      visual: SlideVisual;
      notes: string[];
      source?: string;
    });

export type StoryBlockKind = StoryBlock['kind'];
