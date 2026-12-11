/**
 * The data-source adapter shape and its normalize helpers. Each adapter knows
 * how to (a) execute a non-Snowflake data-source tool and (b) normalize its
 * result into the canonical `{ columns, rows: object[] }` tabular shape that
 * `rebuildWidgetConfig` consumes. `pushDown` declares which tool arguments
 * accept fetch-time filter values and how to coerce them.
 *
 * Adapters are declared by the connector that owns the tool (`dataSources` in
 * src/lib/agent/connectors); registry.ts collects them.
 */

import type { ConnectorSetup } from '@/lib/agent/connectors/types';

export type Tabular = { columns: string[]; rows: Record<string, unknown>[] };

/** How a pushed-down filter value is coerced before becoming a tool argument. */
export type PushDownRole = 'scalar' | 'csv' | 'array';

export interface DataSourceAdapter {
  tool: string;
  execute: (args: Record<string, unknown>, connectors: ConnectorSetup) => Promise<unknown>;
  normalize: (raw: unknown) => Tabular;
  /** tool-arg-name -> coercion role for fetch-time push-down. */
  pushDown?: Record<string, PushDownRole>;
  /** When true, widgets of this source are refreshed serially (API rate limit). */
  rateLimited?: boolean;
}

/** Zip a `columns` header with array-of-array `rows` into objects. */
export function zipRows(columns: string[], rows: unknown): Tabular {
  const arrayRows = Array.isArray(rows) ? (rows as unknown[][]) : [];
  return {
    columns,
    rows: arrayRows.map((r) =>
      Object.fromEntries(columns.map((c, i) => [c, r?.[i] ?? null])),
    ),
  };
}

/** Normalize a `{ columns, rows: unknown[][] }` result. */
export function columnarRows(raw: unknown): Tabular {
  const r = raw as { columns: string[]; rows: unknown };
  return zipRows(r.columns ?? [], r.rows);
}

/** Derive an ordered column list from the union of object-row keys. */
export function columnsFromObjects(rows: Record<string, unknown>[]): string[] {
  const seen = new Set<string>();
  const cols: string[] = [];
  for (const row of rows) {
    for (const k of Object.keys(row)) {
      if (!seen.has(k)) {
        seen.add(k);
        cols.push(k);
      }
    }
  }
  return cols;
}

export function objectRows(rows: unknown): Tabular {
  const objRows = (Array.isArray(rows) ? rows : []) as Record<string, unknown>[];
  return { columns: columnsFromObjects(objRows), rows: objRows };
}
