'use client';

import { ArrowDownRight, ArrowUpRight, Minus } from 'lucide-react';
import { cn } from '@/lib/utils';
import { deltaTone, formatDelta, formatStoryValue } from '@/lib/story/format';
import type { KpiTile } from '@/lib/story/types';
import { Sparkline } from './Sparkline';

const TONE_CLASS = {
  good: 'text-emerald-600 dark:text-emerald-400',
  bad: 'text-red-600 dark:text-red-400',
  neutral: 'text-muted-foreground',
} as const;

function Tile({ tile }: { tile: KpiTile }) {
  const tone = tile.delta ? deltaTone(tile.delta.value, tile.good) : 'neutral';
  const Arrow = !tile.delta || tile.delta.value === 0 ? Minus : tile.delta.value > 0 ? ArrowUpRight : ArrowDownRight;
  return (
    <div className="min-w-0 flex flex-col gap-1 px-3 py-2.5">
      <p className="text-xs font-medium text-muted-foreground truncate">{tile.label}</p>
      <p className="text-2xl font-semibold tabular-nums tracking-tight truncate">
        {formatStoryValue(tile.value, tile.format)}
      </p>
      {tile.delta && (
        <p className={cn('flex items-center gap-0.5 text-xs tabular-nums', TONE_CLASS[tone])}>
          <Arrow className="size-3.5 shrink-0" />
          <span className="font-medium">{formatDelta(tile.delta, tile.format)}</span>
          {tile.delta.label && <span className="text-muted-foreground truncate ml-1">{tile.delta.label}</span>}
        </p>
      )}
      {tile.sparkline && (
        <Sparkline values={tile.sparkline} className={cn('h-7 w-full mt-1', tone === 'neutral' ? 'text-foreground/50' : TONE_CLASS[tone])} />
      )}
    </div>
  );
}

/** 1-4 headline figures side by side; two per row on a phone. */
export function KpiTiles({ tiles }: { tiles: KpiTile[] }) {
  return (
    <div
      className={cn(
        'grid divide-input grid-cols-2 [&>*:nth-child(odd)]:border-r [&>*:nth-child(odd)]:border-input sm:[&>*]:border-r-0 sm:divide-x',
        tiles.length === 1 && 'grid-cols-1 [&>*]:border-r-0',
        tiles.length === 3 && 'sm:grid-cols-3',
        tiles.length >= 4 && 'sm:grid-cols-4',
        tiles.length === 2 && 'sm:grid-cols-2',
      )}
    >
      {tiles.map((tile, i) => (
        <Tile key={i} tile={tile} />
      ))}
    </div>
  );
}
