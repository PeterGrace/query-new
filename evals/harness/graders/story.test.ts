import { describe, expect, it } from 'vitest';
import { storyFailures, summarizeStory } from './story';

const writeup = 'Activation fell 6.1 pts in October (37.3% to 31.2%). '.repeat(5);
const kpis = { type: 'block', data: { kind: 'kpis', tiles: [] } };
const slide = { type: 'block', data: { kind: 'slide', visual: { type: 'chart', chart: { annotations: { events: [] } } } } };
const chart = { type: 'chart', data: { type: 'line' } };

describe('story checks', () => {
  it('passes a short story that opens with KPIs over a full writeup', () => {
    const trace = { artifacts: [kpis, slide, chart], toolCalls: [], finalText: writeup };
    expect(storyFailures(trace, { expectVisuals: true })).toEqual([]);
    expect(summarizeStory(trace)).toMatchObject({ blocks: 2, charts: 1, kinds: ['kpis', 'slide', 'chart'], annotatedCharts: 1 });
  });

  it('flags missing blocks, misplaced KPIs, refused calls and a thin writeup', () => {
    expect(storyFailures({ artifacts: [chart], toolCalls: [], finalText: writeup }, { expectVisuals: true })).toEqual([
      'no story blocks: render_block was never used',
    ]);
    expect(storyFailures({ artifacts: [chart, kpis], toolCalls: [], finalText: writeup }, { expectVisuals: true })).toEqual([
      'kpis block is visual 2, not first',
    ]);
    expect(
      storyFailures(
        { artifacts: [kpis], toolCalls: [{ name: 'render_block', input: {}, result: 'Error: Block not drawn: x' }], finalText: 'See the chart below.' },
        { expectVisuals: true },
      ),
    ).toEqual([
      '1 render_block call(s) refused',
      'writeup is only 20 chars',
      'writeup defers to the visuals instead of stating the finding',
    ]);
  });

  it('flags visuals on a question that needs none', () => {
    expect(storyFailures({ artifacts: [kpis], toolCalls: [], finalText: 'MoM growth is (current - previous) / previous.' }, { expectVisuals: false })).toEqual([
      '1 visuals for a question that needs none',
    ]);
  });
});
