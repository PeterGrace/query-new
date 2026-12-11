import { describe, expect, it } from 'vitest';
import { RUN_SURFACES } from '@/lib/agent/run-surface';
import { CHART_COLORS_DARK, CHART_COLORS_LIGHT } from '@/lib/charts/config';
import {
  SURFACE_GROUPS,
  SURFACE_GROUP_ORDER,
  SURFACE_GROUP_SLOTS,
  USAGE_EXTRA_COLORS,
  activeGroups,
  foldSurfaceRows,
  surfaceGroup,
} from './usage-surface-core';

describe('surfaceGroup', () => {
  it('puts every non-eval surface in exactly one group', () => {
    for (const s of RUN_SURFACES) {
      if (s === 'eval') continue;
      const hits = SURFACE_GROUP_ORDER.filter((g) => (SURFACE_GROUPS[g] as readonly string[]).includes(s));
      expect(hits, s).toHaveLength(1);
      expect(surfaceGroup(s)).toBe(hits[0]);
    }
  });

  it('never groups eval', () => {
    expect(surfaceGroup('eval')).toBeNull();
  });

  it('groups dashboard-scoped surfaces together', () => {
    expect(surfaceGroup('dashboard')).toBe('Dashboards');
    expect(surfaceGroup('drilldown')).toBe('Dashboards');
    expect(surfaceGroup('certification')).toBe('Dashboards');
    expect(surfaceGroup('builder')).toBe('Workflows');
  });

  it('gives monitor runs their own group', () => {
    expect(surfaceGroup('monitor')).toBe('Monitors');
    expect(SURFACE_GROUPS.Monitors).toEqual(['monitor']);
  });
});

describe('foldSurfaceRows', () => {
  const dates = ['2026-09-01', '2026-09-02'];

  it('zero-fills every group for every date', () => {
    expect(foldSurfaceRows([], dates)).toEqual([
      { date: '2026-09-01', Chat: 0, Dashboards: 0, Workflows: 0, Papers: 0, MCP: 0, Slack: 0, Monitors: 0 },
      { date: '2026-09-02', Chat: 0, Dashboards: 0, Workflows: 0, Papers: 0, MCP: 0, Slack: 0, Monitors: 0 },
    ]);
  });

  it('sums surfaces into their group per date', () => {
    const points = foldSurfaceRows(
      [
        { date: '2026-09-01', surface: 'dashboard', value: 2 },
        { date: '2026-09-01', surface: 'drilldown', value: 3 },
        { date: '2026-09-01', surface: 'mcp', value: 1 },
        { date: '2026-09-02', surface: 'chat', value: 4 },
      ],
      dates,
    );
    expect(points[0]).toMatchObject({ Dashboards: 5, MCP: 1, Chat: 0 });
    expect(points[1]).toMatchObject({ Chat: 4, Dashboards: 0 });
  });

  it('drops eval rows and rows for dates outside the series', () => {
    const points = foldSurfaceRows(
      [
        { date: '2026-09-01', surface: 'eval', value: 99 },
        { date: '2026-08-31', surface: 'chat', value: 7 },
      ],
      dates,
    );
    const total = points.reduce((n, p) => n + SURFACE_GROUP_ORDER.reduce((m, g) => m + p[g], 0), 0);
    expect(total).toBe(0);
  });
});

describe('activeGroups', () => {
  it('keeps only groups with a nonzero total, in canonical order', () => {
    const points = foldSurfaceRows(
      [
        { date: '2026-09-01', surface: 'mcp', value: 1 },
        { date: '2026-09-02', surface: 'chat', value: 1 },
      ],
      ['2026-09-01', '2026-09-02'],
    );
    expect(activeGroups(points)).toEqual(['Chat', 'MCP']);
  });

  it('returns nothing for an empty window', () => {
    expect(activeGroups(foldSurfaceRows([], ['2026-09-01']))).toEqual([]);
  });
});

describe('SURFACE_GROUP_SLOTS', () => {
  it('gives every group a distinct palette slot, and MCP keeps slot 5 to match the MCP Tool Calls chart', () => {
    const slots = SURFACE_GROUP_ORDER.map((g) => SURFACE_GROUP_SLOTS[g]);
    expect(new Set(slots).size).toBe(slots.length);
    expect(SURFACE_GROUP_SLOTS.MCP).toBe(5);
  });

  it('resolves every slot to a colour in light and dark, past the shared palette from USAGE_EXTRA_COLORS', () => {
    for (const g of SURFACE_GROUP_ORDER) {
      const slot = SURFACE_GROUP_SLOTS[g];
      const light = slot < CHART_COLORS_LIGHT.length ? CHART_COLORS_LIGHT[slot] : USAGE_EXTRA_COLORS.light[slot - CHART_COLORS_LIGHT.length];
      const dark = slot < CHART_COLORS_DARK.length ? CHART_COLORS_DARK[slot] : USAGE_EXTRA_COLORS.dark[slot - CHART_COLORS_DARK.length];
      expect(light, g).toMatch(/^#[0-9a-f]{6}$/i);
      expect(dark, g).toMatch(/^#[0-9a-f]{6}$/i);
    }
    expect(SURFACE_GROUP_SLOTS.Monitors).toBe(6);
  });

  // A usage-only hue: the chart adapter reads a shared palette colour back as its slot.
  it('keeps the extra colours out of the shared palette, which stays at six', () => {
    expect(CHART_COLORS_LIGHT).toHaveLength(6);
    expect(CHART_COLORS_DARK).toHaveLength(6);
    const shared = [...CHART_COLORS_LIGHT, ...CHART_COLORS_DARK].map((c) => c.toLowerCase());
    for (const c of [...USAGE_EXTRA_COLORS.light, ...USAGE_EXTRA_COLORS.dark]) expect(shared).not.toContain(c.toLowerCase());
  });
});
