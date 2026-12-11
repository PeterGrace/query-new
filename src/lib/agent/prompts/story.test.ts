import { describe, expect, it } from 'vitest';
import { chartTools } from '../tools/charts';
import { resolveStoryBlocks, storyBlocksFromMetadata, withStoryChartTool } from './story';

describe('resolveStoryBlocks', () => {
  it('is on by default for plain web chat and evals', () => {
    expect(resolveStoryBlocks({ setting: undefined, plainChat: true, surface: 'chat' })).toBe(true);
    expect(resolveStoryBlocks({ setting: true, plainChat: true, surface: 'chat' })).toBe(true);
    expect(resolveStoryBlocks({ plainChat: true, surface: 'eval' })).toBe(true);
  });

  it("draws them under a monitor run's report, as its owner's setting says", () => {
    expect(resolveStoryBlocks({ setting: undefined, plainChat: true, surface: 'monitor' })).toBe(true);
    expect(resolveStoryBlocks({ setting: false, plainChat: true, surface: 'monitor' })).toBe(false);
  });

  it('never changes MCP or Slack runs: they get the writeup only', () => {
    expect(resolveStoryBlocks({ setting: true, plainChat: true, surface: 'mcp' })).toBe(false);
    expect(resolveStoryBlocks({ setting: true, plainChat: true, surface: 'slack' })).toBe(false);
  });

  it('is off when the user turned it off, and outside plain chat', () => {
    expect(resolveStoryBlocks({ setting: false, plainChat: true, surface: 'chat' })).toBe(false);
    expect(resolveStoryBlocks({ setting: true, plainChat: false, surface: 'drilldown' })).toBe(false);
  });
});

describe('storyBlocksFromMetadata', () => {
  it('reads only an explicit false as off, so older rows stay on', () => {
    expect(storyBlocksFromMetadata({ story_blocks: false })).toBe(false);
    expect(storyBlocksFromMetadata({ model: 'x' })).toBe(true);
    expect(storyBlocksFromMetadata(null)).toBe(true);
  });
});

describe('withStoryChartTool', () => {
  it('advertises annotations and takeaway on generate_chart only, leaving the original untouched', () => {
    const other = { name: 'query_snowflake', input_schema: { type: 'object' as const, properties: {} } };
    const [chart, query] = withStoryChartTool([...chartTools, other]);
    expect(Object.keys(chart.input_schema.properties as object)).toEqual(expect.arrayContaining(['annotations', 'takeaway', 'x_axis']));
    expect(query).toBe(other);
    expect(Object.keys(chartTools[0].input_schema.properties)).not.toContain('annotations');
  });
});
