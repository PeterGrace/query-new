'use client';

import type { ChartConfig } from '@/types';
import type { SlideVisual } from '@/lib/story/types';
import { ShadcnChart } from '@/components/document/ShadcnChart';
import { SankeyChart } from '@/components/document/SankeyChart';
import { useIsMobile } from '@/hooks/useIsMobile';
import { KpiTiles } from './KpiTiles';
import { StoryTable } from './StoryTable';

/** A chart sized for the flow of a reply, with its takeaway under it. */
export function StoryChart({ chart, height = 'h-[240px] sm:h-[300px]' }: { chart: ChartConfig; height?: string }) {
  const compact = useIsMobile();
  if (!chart.data || chart.data.length === 0) {
    return <p className="text-sm text-muted-foreground py-8 text-center">No data available for chart</p>;
  }
  return (
    <figure className="space-y-2">
      <div className={height}>
        {chart.type === 'sankey'
          ? <SankeyChart config={chart} compact={compact} />
          : <ShadcnChart config={chart} compact={compact} surface="var(--card)" />}
      </div>
      {chart.takeaway && <figcaption className="text-xs text-muted-foreground">{chart.takeaway}</figcaption>}
    </figure>
  );
}

function Visual({ visual }: { visual: SlideVisual }) {
  if (visual.type === 'chart') {
    return (
      <div className="space-y-1">
        {visual.chart.title && <p className="text-xs font-medium text-muted-foreground">{visual.chart.title}</p>}
        <StoryChart chart={visual.chart} />
      </div>
    );
  }
  if (visual.type === 'kpis') return <KpiTiles tiles={visual.tiles} />;
  return <StoryTable table={visual.table} />;
}

interface StorySlideProps {
  kicker?: string;
  headline: string;
  visual: SlideVisual;
  notes: string[];
  source?: string;
}

/**
 * A presentation-style slide: kicker and action title on top, the visual with
 * the notes beside it when there is room (below it otherwise), source last.
 */
export function StorySlide({ kicker, headline, visual, notes, source }: StorySlideProps) {
  return (
    <section className="@container">
      <header className="mb-3 space-y-0.5">
        {kicker && <p className="text-[11px] font-semibold uppercase tracking-wider text-muted-foreground">{kicker}</p>}
        <h4 className="text-base font-semibold leading-snug text-foreground">{headline}</h4>
      </header>
      <div className="grid gap-4 @xl:grid-cols-[minmax(0,1fr)_14rem]">
        <div className="min-w-0">
          <Visual visual={visual} />
        </div>
        <ul className="space-y-2 text-sm leading-snug @xl:border-l @xl:border-input @xl:pl-4 border-t border-input pt-3 @xl:border-t-0 @xl:pt-0">
          {notes.map((note, i) => (
            <li key={i} className="flex gap-2">
              <span className="mt-[0.45em] size-1.5 shrink-0 rounded-full bg-foreground/40" aria-hidden="true" />
              <span>{note}</span>
            </li>
          ))}
        </ul>
      </div>
      {source && <p className="mt-3 text-[11px] text-muted-foreground">Source: {source}</p>}
    </section>
  );
}
