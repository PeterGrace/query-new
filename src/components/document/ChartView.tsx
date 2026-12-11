'use client';

import { useRef } from 'react';
import { ChartConfig } from '@/types';
import { ExportMenu } from './ExportMenu';
import { ShadcnChart } from './ShadcnChart';
import { SankeyChart } from './SankeyChart';
import { useIsMobile } from '@/hooks/useIsMobile';

interface ChartViewProps {
  config: ChartConfig;
  fillParent?: boolean; // When true, fills parent container height instead of using fixed 450px
  containerRef?: React.RefObject<HTMLDivElement | null>; // External ref for export capture
  /** Drawn in an answer: a third shorter than in the side panel. */
  inline?: boolean;
}

export function ChartView({ config, fillParent = false, containerRef, inline = false }: ChartViewProps) {
  const chartRef = useRef<HTMLDivElement>(null);
  // The compact chart treatment used to be keyed off `fillParent`, i.e. "am I
  // in a dashboard widget". A phone needs exactly the same treatment for the
  // same reason — roughly 340px of width — so the two are separated here:
  // `compact` drives layout (margins, legend placement, axis widths) while
  // `fillParent` keeps driving the height/container decision.
  const isNarrow = useIsMobile();
  const compact = fillParent || isNarrow;

  if (!config.data || config.data.length === 0) {
    return (
      <div className="flex items-center justify-center h-64 text-muted-foreground">
        <p>No data available for chart</p>
      </div>
    );
  }

  // Widgets sit on the card surface; standalone charts on the page background.
  const chart = config.type === 'sankey'
    ? <SankeyChart config={config} compact={compact} />
    : <ShadcnChart config={config} compact={compact} inline={inline} surface={fillParent || inline ? 'var(--card)' : 'var(--background)'} />;

  if (fillParent) {
    return (
      <div ref={containerRef ?? chartRef} className="h-full">
        {chart}
      </div>
    );
  }

  return (
    <div className="space-y-4">
      {/* The title wraps within two thirds of the width; Export is an icon in the corner. */}
      <div className="flex items-start justify-between gap-4">
        {config.title ? (
          <h3 className="text-base font-medium text-foreground text-pretty sm:max-w-2/3">{config.title}</h3>
        ) : <span />}
        <ExportMenu chartRef={chartRef} title={config.title} />
      </div>
      {/* A hard 450px is taller than it is wide on a phone, which distorts
          every time series and pushes the reactions and comments below it off
          the screen. */}
      <div
        ref={chartRef}
        className={`relative rounded-lg ${inline ? 'bg-card h-[280px] sm:h-[300px]' : 'bg-background h-[280px] sm:h-[450px]'}`}
      >
        {chart}
      </div>
      {config.takeaway && <p className="text-sm text-muted-foreground">{config.takeaway}</p>}
    </div>
  );
}
