import { ArtifactResultError, withQueryRows } from '@/lib/artifacts/sql';
import { MAX_TABLE_ROWS } from '@/lib/agent/tools/story';
import type { ChartConfig } from '@/types';
import type { StoryBlock } from '@/lib/story/types';
import type { DataBlockKind, PaperTableResult } from './types';

/** Rows a SQL block keeps in the document; the rest is a query away. */
export const TABLE_ROW_CAP = 200;

/**
 * A story or table block's payload with fresh rows. KPI tiles, callouts and
 * slides without a chart hold numbers computed from a query, not its rows, so
 * they can't be refreshed from SQL alone.
 */
export function refreshedPayload(
  kind: Exclude<DataBlockKind, 'chart'>,
  payload: unknown,
  result: { columns: string[]; rows: Record<string, unknown>[]; row_count?: number },
): PaperTableResult | StoryBlock {
  if (kind === 'table') {
    return {
      columns: result.columns,
      rows: result.rows.slice(0, TABLE_ROW_CAP),
      rowCount: result.row_count ?? result.rows.length,
      ...(result.rows.length > TABLE_ROW_CAP && { truncated: true }),
    };
  }
  const block = payload as StoryBlock | null;
  if (block?.kind === 'table') {
    const missing = block.table.columns.filter((c) => !result.columns.includes(c.key));
    if (missing.length) throw new ArtifactResultError(`The result has no ${missing.map((c) => `"${c.key}"`).join(', ')} column, which the table shows.`);
    const keys = block.table.columns.map((c) => c.key);
    return { ...block, table: { ...block.table, rows: result.rows.slice(0, MAX_TABLE_ROWS).map((r) => Object.fromEntries(keys.map((k) => [k, r[k]]))), highlightRows: undefined } };
  }
  if (block?.kind === 'slide' && block.visual.type === 'chart') {
    return { ...block, visual: { type: 'chart', chart: withQueryRows('chart', block.visual.chart as ChartConfig, result) } };
  }
  throw new ArtifactResultError('This block shows figures computed from a query, not its rows: ask query to refresh it.');
}
