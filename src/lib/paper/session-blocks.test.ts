import { beforeEach, describe, expect, it, vi } from 'vitest';

const h = vi.hoisted(() => ({ edit: vi.fn(), readState: vi.fn() }));
vi.mock('@/lib/agent/tools/paper', () => ({ executeEditPaper: h.edit, executeInsertPaperBlock: vi.fn(), preparePaperBlock: vi.fn() }));
vi.mock('./sync', () => ({ PaperTooLargeError: class extends Error {}, readPaperState: h.readState }));

const { sessionBlock, paperBlockKit } = await import('./session-blocks');

const chartRow = { id: 'a1', messageId: 'm1', type: 'chart', title: null, query: 'select 1', queryParams: null, connectionId: null, data: { chart_type: 'bar', title: 'Revenue', data: [], x_axis: 'x', y_axis: 'y' } };

beforeEach(() => {
  vi.spyOn(console, 'error').mockImplementation(() => {});
  h.edit.mockReset();
  h.readState.mockReset();
});

describe('sessionBlock', () => {
  it('carries the reply the artifact came with, so the chart goes in beside its text', () => {
    expect(sessionBlock(chartRow as never, [{ id: 'wh', default: true }] as never)).toMatchObject({ messageId: 'm1', title: 'Revenue', block: { kind: 'chart', sql: 'select 1', connection: 'wh' } });
    expect(sessionBlock({ ...chartRow, messageId: null, query: null } as never, [] as never)).toMatchObject({ messageId: null, block: { kind: 'chart' } });
  });

  it('keeps no SQL for a chart run at another row limit, or whose connection is gone, and says why', () => {
    const limit = sessionBlock({ ...chartRow, queryParams: { limit: 2000 } } as never, [{ id: 'wh', default: true }] as never);
    expect(limit.block).not.toHaveProperty('sql');
    expect(limit.warning).toMatch(/2000-row limit/);
    const gone = sessionBlock({ ...chartRow, connectionId: 'old' } as never, [{ id: 'wh', default: true }] as never);
    expect(gone.block).not.toHaveProperty('sql');
    expect(gone.warning).toMatch(/"old" no longer exists/);
    expect(sessionBlock(chartRow as never, null).warning).toMatch(/could not be read/);
  });
});

describe('insertContent when the opening text\'s last block is unknown', () => {
  const run = async (kit: ReturnType<typeof paperBlockKit>) => {
    h.readState.mockResolvedValue(null);
    h.edit.mockResolvedValue({ error: 'Nope.' });
    return (await kit.insertContent('p1', [{ markdown: 'open' }, { markdown: 'next' }], 1, undefined)).errors;
  };

  it("tells an MCP client to read_paper to find where the item goes, as it always has", async () => {
    expect(await run(paperBlockKit({ userId: 'u', orgId: 'o' }))).toEqual([{ at: 'content[1]', error: 'Nope; read_paper to find where it goes.' }]);
  });

  it("ends the error with the scope's own hint instead, for callers with no read_paper", async () => {
    expect(await run(paperBlockKit({ userId: 'u', orgId: 'o', lostAnchorHint: '.' }))).toEqual([{ at: 'content[1]', error: 'Nope.' }]);
  });
});
