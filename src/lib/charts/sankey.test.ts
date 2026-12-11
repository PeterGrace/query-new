import { describe, it, expect } from 'vitest';
import { buildSankeyGraph, shortenEventLabel } from './sankey';

const keys = { sourceKey: 'SOURCE_EVENT', targetKey: 'TARGET_EVENT', valueKey: 'FLOW_COUNT' };

describe('buildSankeyGraph', () => {
  it('splits a self-loop into two nodes so the graph stays acyclic', () => {
    const graph = buildSankeyGraph([{ SOURCE_EVENT: 'a', TARGET_EVENT: 'a', FLOW_COUNT: 5 }], keys);
    expect(graph.nodes).toEqual([
      { name: 'a', side: 'from' },
      { name: 'a', side: 'to' },
    ]);
    expect(graph.links).toEqual([{ source: 0, target: 1, value: 5 }]);
  });

  it('keeps A->B and B->A from forming a cycle', () => {
    const graph = buildSankeyGraph(
      [
        { SOURCE_EVENT: 'a', TARGET_EVENT: 'b', FLOW_COUNT: 3 },
        { SOURCE_EVENT: 'b', TARGET_EVENT: 'a', FLOW_COUNT: 2 },
      ],
      keys,
    );
    // Every link must run from a 'from' node to a 'to' node.
    for (const link of graph.links) {
      expect(graph.nodes[link.source].side).toBe('from');
      expect(graph.nodes[link.target].side).toBe('to');
    }
  });

  it('merges duplicate edges instead of emitting parallel links', () => {
    const graph = buildSankeyGraph(
      [
        { SOURCE_EVENT: 'a', TARGET_EVENT: 'b', FLOW_COUNT: 3 },
        { SOURCE_EVENT: 'a', TARGET_EVENT: 'b', FLOW_COUNT: 4 },
      ],
      keys,
    );
    expect(graph.links).toHaveLength(1);
    expect(graph.links[0].value).toBe(7);
  });

  it('coerces numeric strings', () => {
    const graph = buildSankeyGraph(
      [{ SOURCE_EVENT: 'a', TARGET_EVENT: 'b', FLOW_COUNT: '12' as unknown as number }],
      keys,
    );
    expect(graph.links[0].value).toBe(12);
  });

  it('drops rows with a missing endpoint or a non-positive value', () => {
    const graph = buildSankeyGraph(
      [
        { SOURCE_EVENT: 'a', TARGET_EVENT: 'b', FLOW_COUNT: 0 },
        { SOURCE_EVENT: 'a', TARGET_EVENT: 'b', FLOW_COUNT: -3 },
        { SOURCE_EVENT: 'a', TARGET_EVENT: 'b', FLOW_COUNT: 'x' as unknown as number },
      ],
      keys,
    );
    expect(graph).toEqual({ nodes: [], links: [] });
  });

  it('returns an empty graph for no rows', () => {
    expect(buildSankeyGraph([], keys)).toEqual({ nodes: [], links: [] });
  });
});

describe('shortenEventLabel', () => {
  it('strips the lifecycle-stage prefix', () => {
    expect(shortenEventLabel('acquisition_login_dialog_opened')).toBe('login_dialog_opened');
    expect(shortenEventLabel('activation_first_report_shared')).toBe('first_report_shared');
  });

  it('leaves other labels alone', () => {
    expect(shortenEventLabel('Other')).toBe('Other');
  });
});
