/**
 * Turns flow rows (source, target, value) into the {nodes, links} shape Recharts'
 * Sankey expects.
 *
 * Nodes are namespaced by side — a "from" node and a "to" node are distinct even
 * when they carry the same label. Real event data routinely contains self-loops
 * (a user whose next event repeats their first) and A->B alongside B->A; either
 * is a cycle in a shared node set, and Recharts' Sankey layout does not terminate
 * on a cyclic graph. Splitting the sides keeps the graph bipartite and acyclic.
 */
import type { ChartData, SankeyKeys } from '@/types';

export interface SankeyNode {
  name: string;
  /** Which column the node came from; drives per-side coloring. */
  side: 'from' | 'to';
}

export interface SankeyLink {
  source: number;
  target: number;
  value: number;
}

export interface SankeyGraph {
  nodes: SankeyNode[];
  links: SankeyLink[];
}

const EMPTY: SankeyGraph = { nodes: [], links: [] };

export function buildSankeyGraph(rows: ChartData[], keys: SankeyKeys): SankeyGraph {
  if (!rows?.length) return EMPTY;

  const nodes: SankeyNode[] = [];
  const indexBySideAndName = new Map<string, number>();

  const nodeIndex = (name: string, side: 'from' | 'to'): number => {
    const mapKey = `${side}\u0000${name}`;
    const existing = indexBySideAndName.get(mapKey);
    if (existing !== undefined) return existing;
    const index = nodes.length;
    nodes.push({ name, side });
    indexBySideAndName.set(mapKey, index);
    return index;
  };

  // Merge duplicate edges rather than emitting parallel links, which Sankey would
  // draw stacked on top of each other.
  const valueByEdge = new Map<string, number>();

  for (const row of rows) {
    const source = row[keys.sourceKey];
    const target = row[keys.targetKey];
    const rawValue = row[keys.valueKey];
    const value = typeof rawValue === 'string' ? Number(rawValue) : rawValue;

    if (source == null || target == null) continue;
    if (typeof value !== 'number' || !Number.isFinite(value) || value <= 0) continue;

    const from = nodeIndex(String(source), 'from');
    const to = nodeIndex(String(target), 'to');
    const edgeKey = `${from}\u0000${to}`;
    valueByEdge.set(edgeKey, (valueByEdge.get(edgeKey) ?? 0) + value);
  }

  if (valueByEdge.size === 0) return EMPTY;

  const links: SankeyLink[] = [...valueByEdge.entries()].map(([edgeKey, value]) => {
    const [source, target] = edgeKey.split('\u0000').map(Number);
    return { source, target, value };
  });

  return { nodes, links };
}

/** Strip the shared prefix funnel events carry so node labels stay readable. */
export function shortenEventLabel(name: string): string {
  return name.replace(/^(acquisition|activation|engagement|retention|monetization)_/, '');
}
