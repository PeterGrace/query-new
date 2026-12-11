import { describe, expect, it, vi } from 'vitest';
import { createRunOutputs } from './run-outputs';
import type { ChartConfig } from '@/types';

const chart = { type: 'bar', title: 'ARR', data: [{ m: 'Oct', arr: 1 }], xAxis: 'm', yAxis: 'arr' } as unknown as ChartConfig;

function outputsWithTwoCharts() {
  let n = 0;
  const outputs = createRunOutputs(() => `id-${++n}`);
  outputs.addChart(chart, { sql: 'select 1', params: { limit: 10 } });
  outputs.addChart(chart, null);
  return outputs;
}

describe('createRunOutputs', () => {
  it('saves the reply and charts under the ids chosen at run start, the ones the chart events carried', async () => {
    let n = 0;
    const outputs = createRunOutputs(() => `id-${++n}`);
    expect(outputs.replyMessageId).toBe('id-1');
    expect(outputs.addChart(chart, { sql: 'select 1', params: { limit: 10 } })).toEqual({ type: 'chart', chart, artifactId: 'id-2' });
    expect(outputs.addChart(chart, null).artifactId).toBe('id-3');

    const reply = vi.fn(async () => {});
    const artifact = vi.fn(async () => {});
    expect(await outputs.save('sess', 'Answer', null, { reply, artifact })).toBe('id-1');
    expect(reply).toHaveBeenCalledWith({ id: 'id-1', sessionId: 'sess', role: 'assistant', content: 'Answer', metadata: null });
    expect(artifact.mock.calls.map((c) => (c as unknown[])[0])).toEqual([
      { id: 'id-2', sessionId: 'sess', messageId: 'id-1', type: 'chart', data: chart, query: 'select 1', queryParams: { limit: 10 } },
      { id: 'id-3', sessionId: 'sess', messageId: 'id-1', type: 'chart', data: chart, query: null, queryParams: null },
    ]);
  });
});

describe('story blocks', () => {
  it('saves blocks as artifacts beside charts, in the order they were made', async () => {
    let n = 0;
    const outputs = createRunOutputs(() => `id-${++n}`);
    const block = { kind: 'callout' as const, tone: 'caveat' as const, body: 'partial' };
    expect(outputs.addBlock(block)).toEqual({ type: 'block', block, artifactId: 'id-2' });
    outputs.addChart(chart, null);
    const artifact = vi.fn(async () => {});
    await outputs.save('sess', 'Answer', null, { reply: async () => {}, artifact });
    expect(artifact.mock.calls.map((c) => (c as unknown[])[0])).toEqual([
      { id: 'id-2', sessionId: 'sess', messageId: 'id-1', type: 'block', data: block, query: null, queryParams: null },
      { id: 'id-3', sessionId: 'sess', messageId: 'id-1', type: 'chart', data: chart, query: null, queryParams: null },
    ]);
  });
});

// run.ts drops the plan's links to whatever unsavedLinks() names: from failRun
// (a failed or cancelled run) and when the run ends without an answer.
describe('unsavedLinks', () => {
  it('names the reply and every chart when nothing was saved (failed, cancelled, or no answer)', () => {
    expect(outputsWithTwoCharts().unsavedLinks()).toEqual({ messageId: 'id-1', artifactIds: ['id-2', 'id-3'] });
  });

  it('is null after a full save, so a later failure keeps the links', async () => {
    const outputs = outputsWithTwoCharts();
    await outputs.save('sess', 'Answer', null, { reply: async () => {}, artifact: async () => {} });
    expect(outputs.unsavedLinks()).toBeNull();
  });

  it('names only the charts that never got saved when an artifact insert throws', async () => {
    const outputs = outputsWithTwoCharts();
    const artifact = vi.fn().mockResolvedValueOnce(undefined).mockRejectedValueOnce(new Error('insert failed'));
    await expect(outputs.save('sess', 'Answer', null, { reply: async () => {}, artifact })).rejects.toThrow('insert failed');
    expect(outputs.unsavedLinks()).toEqual({ artifactIds: ['id-3'] });
  });

  it('names the reply when its own insert throws', async () => {
    const outputs = outputsWithTwoCharts();
    await expect(
      outputs.save('sess', 'Answer', null, { reply: async () => Promise.reject(new Error('down')), artifact: async () => {} }),
    ).rejects.toThrow('down');
    expect(outputs.unsavedLinks()).toEqual({ messageId: 'id-1', artifactIds: ['id-2', 'id-3'] });
  });
});
