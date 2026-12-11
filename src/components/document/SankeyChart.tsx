'use client';

import { ResponsiveContainer, Sankey, Tooltip } from 'recharts';
import { ChartConfig } from '@/types';
import {
  CHART_CHROME,
  type ChartChrome,
  CHART_COLORS,
  CHART_COLORS_DARK,
  CHART_COLORS_LIGHT,
} from '@/lib/charts/config';
import { useTheme } from '@/hooks/useTheme';
import { useBranding } from '@/hooks/useBranding';
import { paletteSlot } from '@/lib/charts/shadcn-adapter';
import { buildSankeyGraph, shortenEventLabel, type SankeyNode } from '@/lib/charts/sankey';

interface SankeyNodeShapeProps {
  x?: number;
  y?: number;
  width?: number;
  height?: number;
  index?: number;
  payload?: SankeyNode & { value?: number };
  colors?: string[];
  chrome?: ChartChrome;
}

/**
 * Sankey node: a slim bar plus a label placed outside the column, so labels read
 * left-to-right on the source side and right-to-left on the target side rather
 * than overlapping the flows.
 */
function SankeyNodeShape({ x, y, width, height, payload, colors, chrome }: SankeyNodeShapeProps) {
  if (x == null || y == null || width == null || height == null || !payload) return null;
  const palette = colors ?? CHART_COLORS;
  const ink = chrome ?? CHART_CHROME.light;
  const isSource = payload.side === 'from';
  const fill = isSource ? palette[0] : palette[1 % palette.length];
  const label = shortenEventLabel(payload.name);

  return (
    <g>
      <rect x={x} y={y} width={width} height={height} fill={fill} rx={2} />
      <text
        x={isSource ? x - 6 : x + width + 6}
        y={y + height / 2}
        textAnchor={isSource ? 'end' : 'start'}
        dominantBaseline="middle"
        fontSize={11}
        fill={ink.tick}
      >
        {label}
      </text>
      {payload.value != null && (
        <text
          x={isSource ? x - 6 : x + width + 6}
          y={y + height / 2 + 12}
          textAnchor={isSource ? 'end' : 'start'}
          dominantBaseline="middle"
          fontSize={10}
          fill={ink.axis}
        >
          {payload.value.toLocaleString()}
        </text>
      )}
    </g>
  );
}

interface SankeyTooltipProps {
  active?: boolean;
  payload?: { payload?: Record<string, unknown> }[];
}

function SankeyTooltip({ active, payload }: SankeyTooltipProps) {
  if (!active || !payload?.length) return null;
  const entry = payload[0]?.payload as
    | { source?: SankeyNode; target?: SankeyNode; value?: number; name?: string }
    | undefined;
  if (!entry) return null;

  // Recharts reuses this tooltip for both nodes and links; a link carries
  // source/target objects, a node does not.
  const isLink = entry.source != null && entry.target != null;
  return (
    <div className="rounded-lg border border-border/50 bg-background px-2.5 py-1.5 text-xs shadow-xl">
      {isLink ? (
        <>
          <div className="font-medium">
            {shortenEventLabel(entry.source!.name)} → {shortenEventLabel(entry.target!.name)}
          </div>
          <div className="text-muted-foreground">{entry.value?.toLocaleString()} users</div>
        </>
      ) : (
        <>
          <div className="font-medium">{shortenEventLabel(entry.name ?? '')}</div>
          <div className="text-muted-foreground">{entry.value?.toLocaleString()} users</div>
        </>
      )}
    </div>
  );
}

/**
 * Node colours. generate_chart and the dashboard tools store the built-in
 * palette in `config.colors` by default, so with an org palette those colours
 * are read back as slots, as the shadcn adapter does; any other colour is a
 * deliberate override.
 */
export function sankeyColors(config: ChartConfig, orgPalette: readonly string[], isDark: boolean): string[] {
  if (orgPalette.length === 0) return config.colors ?? (isDark ? CHART_COLORS_DARK : CHART_COLORS_LIGHT);
  if (!config.colors) return [...orgPalette];
  return config.colors.map((color) => {
    const slot = paletteSlot(color);
    return slot === -1 ? color : orgPalette[slot % orgPalette.length];
  });
}

/**
 * Flow diagram for `type: 'sankey'`. shadcn/ui ships no Sankey, so this is
 * drawn with recharts directly; the tooltip matches ChartTooltipContent.
 */
export function SankeyChart({ config, compact }: { config: ChartConfig; compact: boolean }) {
  // 'vibe' is a light theme (card L 0.96), so only 'dark' takes the dark steps.
  const { resolvedTheme } = useTheme();
  const isDark = resolvedTheme === 'dark';
  const { chartPalette } = useBranding();
  const colors = sankeyColors(config, chartPalette, isDark);
  const chrome = isDark ? CHART_CHROME.dark : CHART_CHROME.light;

  const keys = config.sankey;
  if (!keys) return null;
  const graph = buildSankeyGraph(config.data, keys);
  if (graph.links.length === 0) return null;

  return (
    <ResponsiveContainer width="100%" height="100%">
      <Sankey
        data={graph}
        nodePadding={compact ? 14 : 24}
        nodeWidth={10}
        // Wide side margins: node labels render outside the columns, and the
        // raw event names are long enough to clip against the panel edge.
        // On a phone 170+190 exceeds the entire chart width, leaving a
        // zero-width plot area and an apparently empty chart, so the narrow
        // case trades label room for having a diagram at all.
        margin={
          compact
            ? { top: 12, right: 56, bottom: 12, left: 48 }
            : { top: 12, right: 190, bottom: 12, left: 170 }
        }
        // Neutral links: with dozens of overlapping ribbons a hued fill
        // stacks into a solid wash and the node colours stop carrying identity.
        link={{ stroke: chrome.linkNeutral, strokeOpacity: 0.16, fill: chrome.linkNeutral, fillOpacity: 0.16 }}
        node={<SankeyNodeShape colors={colors} chrome={chrome} />}
      >
        <Tooltip content={<SankeyTooltip />} />
      </Sankey>
    </ResponsiveContainer>
  );
}
