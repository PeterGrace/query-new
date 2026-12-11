'use client';

import { cn } from '@/lib/utils';
import { formatStoryValue } from '@/lib/story/format';
import type { StoryColumn, StoryTable as StoryTableData } from '@/lib/story/types';

function numeric(value: unknown): number | null {
  const n = typeof value === 'number' ? value : typeof value === 'string' && value.trim() !== '' ? Number(value) : NaN;
  return Number.isFinite(n) ? n : null;
}

function isNumericColumn(column: StoryColumn, rows: Record<string, unknown>[]): boolean {
  if (column.format === 'text') return false;
  if (column.format) return true;
  return rows.some((r) => numeric(r[column.key]) !== null) && rows.every((r) => r[column.key] == null || numeric(r[column.key]) !== null);
}

/** A short table: right-aligned figures, optional inline bars, coloured deltas, highlighted rows. */
export function StoryTable({ table }: { table: StoryTableData }) {
  const { columns, rows } = table;
  const highlighted = new Set(table.highlightRows ?? []);
  const numericCols = new Set(columns.filter((c) => isNumericColumn(c, rows)).map((c) => c.key));
  const maxAbs = new Map(
    columns
      .filter((c) => c.bar)
      .map((c) => [c.key, Math.max(...rows.map((r) => Math.abs(numeric(r[c.key]) ?? 0)), 0) || 1]),
  );

  return (
    <div className="overflow-x-auto overscroll-x-contain">
      <table className="w-full border-collapse text-sm">
        <thead>
          <tr className="border-b border-input">
            {columns.map((c) => (
              <th
                key={c.key}
                className={cn(
                  'px-2.5 py-2 text-xs font-medium text-muted-foreground whitespace-nowrap',
                  numericCols.has(c.key) ? 'text-right' : 'text-left',
                )}
              >
                {c.label ?? c.key}
              </th>
            ))}
          </tr>
        </thead>
        <tbody>
          {rows.map((row, i) => (
            <tr
              key={i}
              className={cn('border-b border-input/60 last:border-0', highlighted.has(i) && 'bg-accent/60 font-medium')}
            >
              {columns.map((c) => {
                const value = row[c.key];
                const n = numeric(value);
                const isNum = numericCols.has(c.key);
                const text = formatStoryValue(value, c.format ?? (isNum ? 'number' : 'text'));
                const tone =
                  c.diverging && n !== null && n !== 0
                    ? n > 0
                      ? 'text-emerald-600 dark:text-emerald-400'
                      : 'text-red-600 dark:text-red-400'
                    : undefined;
                const shown = c.diverging && n !== null && n > 0 ? `+${text}` : text;
                return (
                  <td key={c.key} className={cn('px-2.5 py-1.5', isNum ? 'text-right tabular-nums whitespace-nowrap' : 'text-left')}>
                    {c.bar && n !== null ? (
                      <div className="flex items-center justify-end gap-2">
                        <span className={tone}>{shown}</span>
                        <span className="relative h-2 w-16 sm:w-24 shrink-0 rounded-full bg-muted overflow-hidden">
                          <span
                            className={cn('absolute inset-y-0 left-0 rounded-full', n < 0 ? 'bg-red-500/70' : 'bg-foreground/60')}
                            style={{ width: `${(Math.abs(n) / (maxAbs.get(c.key) ?? 1)) * 100}%` }}
                          />
                        </span>
                      </div>
                    ) : (
                      <span className={tone}>{shown}</span>
                    )}
                  </td>
                );
              })}
            </tr>
          ))}
        </tbody>
      </table>
    </div>
  );
}
