import { beforeEach, describe, expect, it, vi } from 'vitest';

const inserted: Array<Record<string, unknown>> = [];
let failInsert = false;

vi.mock('@/lib/db', () => ({
  db: {
    insert: () => ({
      values: async (row: Record<string, unknown>) => {
        if (failInsert) throw new Error('db down');
        inserted.push(row);
      },
    }),
  },
}));

const { recordInferenceError } = await import('./usage-recorder');

const meta = { statusCode: 529, errorType: 'overloaded_error', requestId: 'req_1', message: 'Overloaded' };
const at = new Date('2026-10-08T20:54:32Z');

beforeEach(() => {
  inserted.length = 0;
  failInsert = false;
});

describe('recordInferenceError', () => {
  it('writes one row with the error time, not the insert time', async () => {
    await recordInferenceError({
      runId: 'r1',
      source: 'main',
      model: 'us.anthropic.claude-opus-5-5',
      meta,
      attempt: 2,
      final: false,
      createdAt: at,
    });
    expect(inserted).toEqual([
      {
        runId: 'r1',
        source: 'main',
        model: 'us.anthropic.claude-opus-5-5',
        statusCode: 529,
        errorType: 'overloaded_error',
        message: 'Overloaded',
        requestId: 'req_1',
        attempt: 2,
        final: false,
        createdAt: at,
      },
    ]);
  });

  it('never throws when the insert fails', async () => {
    failInsert = true;
    const spy = vi.spyOn(console, 'error').mockImplementation(() => {});
    await expect(
      recordInferenceError({ runId: 'r', source: 'subagent', model: 'm', meta, attempt: 1, final: true, createdAt: at }),
    ).resolves.toBeUndefined();
    expect(spy).toHaveBeenCalled();
    spy.mockRestore();
  });
});
