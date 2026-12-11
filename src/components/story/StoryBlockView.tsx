'use client';

import type { StoryBlock } from '@/lib/story/types';
import { KpiTiles } from './KpiTiles';
import { StoryCallout } from './StoryCallout';
import { StorySlide } from './StorySlide';
import { StoryTable } from './StoryTable';

const CARD = 'rounded-surface border border-input bg-card';

/** One story block, framed for the flow of a chat reply. */
export function StoryBlockView({ block }: { block: StoryBlock }) {
  switch (block.kind) {
    case 'callout':
      return <StoryCallout tone={block.tone} title={block.title} body={block.body} />;
    case 'kpis':
      return (
        <div className={CARD}>
          {block.title && <p className="px-3 pt-2.5 text-xs font-medium text-muted-foreground">{block.title}</p>}
          <KpiTiles tiles={block.tiles} />
        </div>
      );
    case 'table':
      return (
        <div className={`${CARD} py-1`}>
          {block.title && <p className="px-3 pt-2 pb-1 text-sm font-medium">{block.title}</p>}
          <StoryTable table={block.table} />
          {block.caption && <p className="px-3 pt-1 pb-2 text-xs text-muted-foreground">{block.caption}</p>}
        </div>
      );
    case 'slide':
      return (
        <div className={`${CARD} p-4`}>
          <StorySlide kicker={block.kicker} headline={block.headline} visual={block.visual} notes={block.notes} source={block.source} />
        </div>
      );
    default:
      return null;
  }
}
