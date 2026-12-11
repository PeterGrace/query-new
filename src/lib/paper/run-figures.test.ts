import { PgDialect } from 'drizzle-orm/pg-core';
import { describe, expect, it, vi } from 'vitest';

/** A paper run's figures: the ones it didn't place are deleted when it ends, so they don't fill the paper's image limit. */

const h = vi.hoisted(() => ({ deletes: [] as unknown[], json: null as unknown }));
vi.mock('@/lib/db', () => ({ db: { delete: () => ({ where: async (cond: unknown) => void h.deletes.push(cond) }) } }));
vi.mock('./sync', () => ({ readPaperJSON: vi.fn(async () => h.json) }));
vi.mock('./service', async () => {
  const { assetIdsIn } = await vi.importActual<typeof import('./service')>('./service');
  return { assetIdsIn };
});

const { dropUnplacedFigures, rememberRunFigure } = await import('./run-figures');

const PLACED = '11111111-1111-4111-8111-111111111111';
const UNPLACED = '22222222-2222-4222-8222-222222222222';

describe('dropUnplacedFigures', () => {
  it('deletes the figures the run saved and the paper (pending suggestions included) does not hold, once', async () => {
    h.json = {
      type: 'doc',
      content: [{ type: 'image', attrs: { assetId: PLACED, suggestion: { id: 's1', kind: 'insert', author: 'query', runId: 'run-1' } } }],
    };
    rememberRunFigure('run-1', 'p1', PLACED);
    rememberRunFigure('run-1', 'p1', UNPLACED);
    await dropUnplacedFigures('run-1', 'org');
    expect(h.deletes).toHaveLength(1);
    const { params } = new PgDialect().sqlToQuery(h.deletes[0] as never);
    expect(params).toContain(UNPLACED);
    expect(params).not.toContain(PLACED);
    expect(params).toContain('agent');
    // Forgotten once done: a second end deletes nothing.
    await dropUnplacedFigures('run-1', 'org');
    expect(h.deletes).toHaveLength(1);
  });

  it('deletes nothing for a run that placed every figure, or saved none', async () => {
    h.deletes = [];
    h.json = { type: 'doc', content: [{ type: 'image', attrs: { assetId: PLACED } }] };
    rememberRunFigure('run-2', 'p1', PLACED);
    await dropUnplacedFigures('run-2', 'org');
    await dropUnplacedFigures('run-3', 'org');
    expect(h.deletes).toHaveLength(0);
  });
});
