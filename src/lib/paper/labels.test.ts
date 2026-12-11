import { beforeEach, describe, expect, it, vi } from 'vitest';

/** Labels by name for the agent and MCP: each label once, however its name is spelled. The DB is mocked. */

const inserted: { labelId: string }[][] = [];
vi.mock('@/lib/db', () => ({
  db: {
    transaction: async (fn: (tx: unknown) => Promise<void>) =>
      fn({
        select: () => ({ from: () => ({ where: async () => [] }) }),
        delete: () => ({ where: async () => {} }),
        insert: () => ({ values: (rows: { labelId: string }[]) => (inserted.push(rows), { onConflictDoNothing: async () => {} }) }),
      }),
  },
}));
const byName: Record<string, string> = { board: 'l-board', 'q3 board': 'l-q3' };
vi.mock('@/lib/labels/queries', async (importOriginal) => ({
  ...(await importOriginal<typeof import('@/lib/labels/queries')>()),
  findLabelByName: vi.fn(async (name: string) => (byName[name.toLowerCase()] ? { id: byName[name.toLowerCase()] } : null)),
  getPaperLabels: vi.fn(async () => []),
}));
const findOrCreateLabel = vi.hoisted(() => vi.fn(async ({ name }: { name: string }) => ({ label: { id: 'l-' + name.trim().replace(/\s+/g, ' ').toLowerCase() } })));
vi.mock('@/lib/labels/attach', () => ({ findOrCreateLabel }));

const { labelIdsByName, setPaperLabelsByName } = await import('./labels');
const USER = { id: 'u1', email: 'u1@acme.com' };

beforeEach(() => {
  inserted.length = 0;
  findOrCreateLabel.mockClear();
});

describe('labelIdsByName', () => {
  it('gives each label once, so an all-of filter can still match', async () => {
    expect(await labelIdsByName(['Board', 'board', ' BOARD '], 'o1')).toEqual({ ids: ['l-board'] });
  });

  it('finds a name typed with extra spaces, as the label was saved', async () => {
    expect(await labelIdsByName(['Q3   Board'], 'o1')).toEqual({ ids: ['l-q3'] });
  });

  it('names an unknown label', async () => {
    expect(await labelIdsByName(['Board', 'Nope'], 'o1')).toEqual({ error: 'No label named "Nope".' });
  });
});

describe('setPaperLabelsByName', () => {
  it('counts names that only differ in case or spacing once against the cap', async () => {
    const r = await setPaperLabelsByName('p1', ['a', 'b', 'c', 'd', 'Q3  Board', 'q3 board'], USER, 'o1');
    expect(r).not.toHaveProperty('error');
    expect(findOrCreateLabel).toHaveBeenCalledTimes(5);
    expect(inserted[0].map((r) => r.labelId)).toEqual(['l-a', 'l-b', 'l-c', 'l-d', 'l-q3 board']);
  });

  it('refuses more than five distinct labels', async () => {
    expect(await setPaperLabelsByName('p1', ['a', 'b', 'c', 'd', 'e', 'f'], USER, 'o1')).toEqual({ error: 'A paper can have at most 5 labels.' });
    expect(findOrCreateLabel).not.toHaveBeenCalled();
  });
});
