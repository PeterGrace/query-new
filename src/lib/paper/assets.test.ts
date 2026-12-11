import { beforeEach, describe, expect, it, vi } from 'vitest';
import type { SQL } from 'drizzle-orm';

/** savePaperAsset keeps a paper's images under PAPER_ASSETS_MAX_BYTES, checked under a per-paper lock. */

const locks = vi.hoisted(() => [] as string[]);
vi.mock('@/lib/db', async () => {
  const { recordingDb } = await import('@/test-utils/query-recorder');
  const { PgDialect } = await import('drizzle-orm/pg-core');
  const dialect = new PgDialect();
  const tx = { ...recordingDb, execute: async (q: SQL) => { const { sql, params } = dialect.sqlToQuery(q); locks.push(`${sql} ${params.join(',')}`); return []; } };
  return { db: { ...recordingDb, transaction: async (fn: (t: typeof tx) => unknown) => fn(tx) } };
});

const { queries } = await import('@/test-utils/query-recorder');
const { PAPER_ASSETS_MAX_BYTES, PaperAssetsFullError, readPaperAsset, savePaperAsset } = await import('./assets');

const PAPER_ID = '11111111-1111-4111-8111-111111111111';
const save = (n: number) => savePaperAsset({ paperId: PAPER_ID, orgId: 'org1', content: new Uint8Array(n), contentType: 'image/png', source: 'upload' });

beforeEach(() => {
  queries.reset();
  locks.length = 0;
});

describe('savePaperAsset', () => {
  it("refuses an image past the paper's budget, inserting nothing", async () => {
    queries.queue([{ bytes: String(PAPER_ASSETS_MAX_BYTES - 10) }]);
    await expect(save(11)).rejects.toBeInstanceOf(PaperAssetsFullError);
    expect(queries.recorded.map((q) => q.shape.split('(')[0])).toEqual(['select']);
    expect(queries.recorded[0].shape).toContain('from(paper_assets).where(');
    expect(locks).toEqual([`SELECT pg_advisory_xact_lock(hashtext($1)) query-new:paper-assets:${PAPER_ID}`]);
  });

  it('saves one that fits exactly', async () => {
    queries.queue([{ bytes: String(PAPER_ASSETS_MAX_BYTES - 10) }], [{ id: 'a1', contentType: 'image/png', bytes: 10 }]);
    expect(await save(10)).toEqual({ id: 'a1', contentType: 'image/png', bytes: 10 });
    expect(queries.recorded.map((q) => q.shape.split('(')[0])).toEqual(['select', 'insert']);
  });
});

describe('readPaperAsset', () => {
  it('refuses a non-UUID id without a query', async () => {
    expect(await readPaperAsset(PAPER_ID, 'org1', '------------------------------------')).toBeNull();
    expect(queries.recorded).toEqual([]);
  });
});
