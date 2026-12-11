'use client';

import type { ChartAggregate } from '@/types';

interface AggregateViewProps {
  aggregate: ChartAggregate;
}

/** SQL NULL (SUM over an empty window) or an empty string: no figure. */
const isEmpty = (value: number | string | null) => value === null || value === undefined || value === '';

function formatFigure(value: number | string | null): string {
  // As KPICard shows an empty value.
  if (isEmpty(value)) return '—';
  const n = typeof value === 'string' ? Number(value) : value;
  if (typeof n !== 'number' || !Number.isFinite(n)) return String(value);
  // Rates arrive as small decimals and should keep their precision; counts are
  // large and read better grouped with no decimals.
  const maximumFractionDigits = Math.abs(n) < 1000 ? 2 : 0;
  return n.toLocaleString(undefined, { maximumFractionDigits });
}

/** Period-level figures shown in place of the chart. */
export function AggregateView({ aggregate }: AggregateViewProps) {
  const entries = Object.entries(aggregate.values ?? {});

  if (entries.length === 0) {
    return (
      <div className="flex h-full items-center justify-center text-sm text-muted-foreground">
        No aggregate available
      </div>
    );
  }

  const isSingle = entries.length === 1;

  return (
    <div className="flex h-full flex-col overflow-auto px-4 py-3">
      <div className="m-auto flex w-full flex-col gap-3">
        <div
          className={
            isSingle
              ? 'flex flex-col items-center'
              : 'grid gap-x-6 gap-y-3 [grid-template-columns:repeat(auto-fit,minmax(120px,1fr))]'
          }
        >
          {entries.map(([key, value]) => (
            <div key={key} className={isSingle ? 'text-center' : ''}>
              <div
                className={`font-semibold tabular-nums text-foreground ${isSingle ? 'text-5xl' : 'text-2xl'}`}
              >
                {formatFigure(value)}
                {aggregate.suffix && !isEmpty(value) && (
                  <span className={isSingle ? 'ml-1 text-3xl text-muted-foreground' : 'ml-0.5 text-lg text-muted-foreground'}>
                    {aggregate.suffix}
                  </span>
                )}
              </div>
              <div className="mt-0.5 text-xs text-muted-foreground">{isSingle ? aggregate.label : key}</div>
            </div>
          ))}
        </div>
        {aggregate.note && (
          <p className="text-center text-[11px] leading-snug text-muted-foreground">{aggregate.note}</p>
        )}
      </div>
    </div>
  );
}
