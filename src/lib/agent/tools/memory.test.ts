import { PgDialect } from 'drizzle-orm/pg-core';
import { beforeEach, describe, expect, it, vi } from 'vitest';

/**
 * The memory tool acts only in the run's org. The DB is mocked: each query's
 * where-clause is rendered so the test sees the org it filters by.
 */

type Query = Parameters<PgDialect['sqlToQuery']>[0];
const dialect = new PgDialect();
const wheres: Array<{ sql: string; params: unknown[] }> = [];
const inserted: Array<Record<string, unknown>> = [];
let selectRows: unknown[] = [];
/** What the author lookup (the profiles row, not org data) finds: none once the account is deleted. */
let authorRows: unknown[] = [];
let insertError: unknown = null;

function filtered(rows: () => unknown[]) {
  return {
    where: (cond: Query) => {
      const query = dialect.sqlToQuery(cond);
      const result = Promise.resolve(query.sql.includes('"profiles"') ? authorRows : rows());
      if (!query.sql.includes('"profiles"')) wheres.push(query);
      return Object.assign(result, { for: () => result });
    },
  };
}

vi.mock('@/lib/db', () => {
  const db = {
    select: () => ({ from: () => filtered(() => selectRows) }),
    update: () => ({ set: () => filtered(() => []) }),
    delete: () => filtered(() => []),
    insert: () => ({
      values: async (row: Record<string, unknown>) => {
        if (insertError) throw insertError;
        inserted.push(row);
      },
    }),
    transaction: <T>(fn: (tx: unknown) => Promise<T>) => fn(db),
  };
  return { db };
});

const { executeMemoryCommand, MEMORY_READ_ONLY } = await import('./memory');

beforeEach(() => {
  wheres.length = 0;
  inserted.length = 0;
  selectRows = [];
  authorRows = [{ id: 'u1' }];
  insertError = null;
});

function expectEveryQueryInOrg(orgId: string) {
  expect(wheres.length).toBeGreaterThan(0);
  for (const w of wheres) {
    expect(w.sql).toContain('"org_id" = $');
    expect(w.params).toContain(orgId);
  }
}

describe('executeMemoryCommand', () => {
  it('reads only the run\'s org', async () => {
    selectRows = [{ path: '/memories/a.md', content: 'x' }];
    await executeMemoryCommand('u1', 'org-a', { command: 'view', path: '/memories' });
    await executeMemoryCommand('u1', 'org-a', { command: 'view', path: '/memories/a.md' });
    expectEveryQueryInOrg('org-a');
  });

  it('updates, renames and deletes only in the run\'s org', async () => {
    selectRows = [{ content: 'one\ntwo' }];
    await executeMemoryCommand('u1', 'org-a', { command: 'str_replace', path: '/memories/a.md', old_str: 'one', new_str: '1' });
    await executeMemoryCommand('u1', 'org-a', { command: 'insert', path: '/memories/a.md', insert_line: 1, insert_text: 'x' });
    await executeMemoryCommand('u1', 'org-a', { command: 'rename', path: '/memories/a.md', new_path: '/memories/b.md' });
    await executeMemoryCommand('u1', 'org-a', { command: 'delete', path: '/memories/b.md' });
    expect(wheres).toHaveLength(6);
    expectEveryQueryInOrg('org-a');
  });

  it('creates in the run\'s org', async () => {
    expect(await executeMemoryCommand('u1', 'org-a', { command: 'create', path: '/memories/a.md', file_text: 'hi' })).toBe(
      'Created /memories/a.md',
    );
    expectEveryQueryInOrg('org-a');
    expect(inserted).toEqual([{ orgId: 'org-a', userId: 'u1', path: '/memories/a.md', content: 'hi' }]);
  });

  it("saves nothing for an author whose account was deleted while the run went on", async () => {
    authorRows = [];
    const out = await executeMemoryCommand('u1', 'org-a', { command: 'create', path: '/memories/a.md', file_text: 'hi' });
    expect(out).toBe('Error: this account has been deleted, so nothing can be saved to its memory.');
    expect(inserted).toEqual([]);
  });

  it('read-only (an eval run) views but refuses every write before touching the database', async () => {
    selectRows = [{ content: 'x' }];
    expect(await executeMemoryCommand('u1', 'org-a', { command: 'view', path: '/memories/a.md' }, { readOnly: true })).toContain('x');
    wheres.length = 0;
    for (const command of ['create', 'str_replace', 'insert', 'delete', 'rename'] as const) {
      expect(await executeMemoryCommand('u1', 'org-a', { command, path: '/memories/a.md', file_text: 'hi' }, { readOnly: true })).toBe(MEMORY_READ_ONLY);
    }
    expect(wheres).toEqual([]);
    expect(inserted).toEqual([]);
  });

  it('answers with a tool error when a racing write in the same org took the path', async () => {
    insertError = Object.assign(new Error('Failed query'), { cause: { code: '23505' } });
    const out = await executeMemoryCommand('u1', 'org-b', { command: 'create', path: '/memories/a.md', file_text: 'hi' });
    expect(out).toBe('Error: File already exists at /memories/a.md. Use a different path.');
  });
});
