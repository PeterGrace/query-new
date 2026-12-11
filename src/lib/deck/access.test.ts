import { PgDialect } from 'drizzle-orm/pg-core';
import { beforeEach, describe, expect, it, vi } from 'vitest';

/**
 * resolveDeckAccess looks the deck up only in the given org, so another org's
 * deck answers 'none', like a missing one. The DB is mocked: each where-clause
 * is rendered so the test sees the org it filters by.
 */

type Query = Parameters<PgDialect['sqlToQuery']>[0];
const dialect = new PgDialect();
const wheres: Array<{ sql: string; params: unknown[] }> = [];
const results: unknown[][] = [];

vi.mock('@/lib/db', () => ({
  db: {
    select: () => ({
      from: () => ({
        where: (cond: Query) => {
          wheres.push(dialect.sqlToQuery(cond));
          return Promise.resolve(results.shift() ?? []);
        },
      }),
    }),
  },
}));

const { resolveDeckAccess } = await import('./access');

beforeEach(() => {
  wheres.length = 0;
  results.length = 0;
});

describe('resolveDeckAccess', () => {
  it('looks the deck up in the given org', async () => {
    results.push([{ ownerId: 'u1', visibility: 'private' }], []);
    expect(await resolveDeckAccess('d1', 'u1', 'org-a')).toBe('owner');
    expect(wheres[0].sql).toContain('"decks"."org_id" = $');
    expect(wheres[0].params).toEqual(expect.arrayContaining(['d1', 'org-a']));
  });

  it("answers 'none' when the deck isn't in the org, without reading shares", async () => {
    results.push([]);
    expect(await resolveDeckAccess('d1', 'u1', 'org-b')).toBe('none');
    expect(wheres).toHaveLength(1);
    expect(wheres[0].params).toContain('org-b');
  });
});
