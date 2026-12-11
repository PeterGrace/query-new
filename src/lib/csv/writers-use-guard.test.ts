import { beforeEach, describe, expect, it, vi } from 'vitest';
import { csvStream } from '@/lib/download/csv';
import { generateCsv } from '@/lib/slack/csv';
import { guardFormula } from './escape';

vi.mock('./escape', async (importOriginal) => {
  const actual = await importOriginal<typeof import('./escape')>();
  return { guardFormula: vi.fn(actual.guardFormula) };
});

// Every CSV writer in src goes through the one shared guard.
describe('CSV writers', () => {
  beforeEach(() => vi.mocked(guardFormula).mockClear());

  it('the query download (csvStream) uses guardFormula', async () => {
    await new Response(csvStream(['V'], [{ V: '=1' }])).arrayBuffer();
    expect(guardFormula).toHaveBeenCalledWith('=1', '=1');
  });

  it('the Slack attachment (generateCsv) uses guardFormula', () => {
    generateCsv(['V'], [{ V: '=1' }]);
    expect(guardFormula).toHaveBeenCalledWith('=1', '=1');
  });
});
