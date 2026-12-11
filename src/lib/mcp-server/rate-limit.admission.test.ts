import { beforeEach, describe, expect, it, vi } from 'vitest';
import { PgDialect } from 'drizzle-orm/pg-core';
import type { SQL } from 'drizzle-orm';
import { mcpAuditLog } from '@/lib/db/schema';

const rows: { userId: string; orgId: string; tokenId: string }[] = [];
const predicates: { sql: string; params: unknown[] }[] = [];
const operations: string[] = [];
vi.mock('@/lib/db', () => ({ db: {
  transaction: async (fn: (tx: unknown) => Promise<unknown>) => fn({
    execute: async (query: SQL) => {
      operations.push('lock');
      expect(new PgDialect().sqlToQuery(query).sql).toContain('pg_advisory_xact_lock');
    },
    select: () => ({ from: (table: unknown) => ({ where: async (where: SQL) => {
      operations.push('count');
      const query = new PgDialect().sqlToQuery(where);
      if (table !== mcpAuditLog || query.sql.includes('outcome')) return [{ count: 0 }];
      predicates.push(query);
      const [identity, org] = query.params;
      const byUser = query.sql.includes('user_id');
      return [{ count: rows.filter((r) => (byUser ? r.userId : r.tokenId) === identity && r.orgId === org).length }];
    } }) }),
    insert: () => ({ values: (row: (typeof rows)[number]) => ({ returning: async () => {
      operations.push('reserve');
      rows.push(row);
      return [{ id: String(rows.length) }];
    } }) }),
  }),
} }));
const { admitMcpCall } = await import('./rate-limit');
const call = (userId: string, orgId: string, tokenId: string) => admitMcpCall({ userId, orgId, tokenId, toolName: 'get_analysis_result' });

beforeEach(() => { rows.length = 0; predicates.length = 0; operations.length = 0; });

describe('MCP per-user/org admission', () => {
  it('shares the window across tokens without taking another tenant or user budget', async () => {
    for (let i = 0; i < 20; i++) expect((await call('u1', 'org-a', `token-${i % 2}`)).allowed).toBe(true);
    expect((await call('u1', 'org-a', 'new-token')).allowed).toBe(false);
    expect((await call('u2', 'org-a', 'other-user')).allowed).toBe(true);
    expect((await call('u1', 'org-b', 'other-org')).allowed).toBe(true);
    expect(predicates[0].sql).toContain('user_id');
    expect(predicates[0].sql).not.toContain('token_id');
    expect(predicates[0].params.slice(0, 2)).toEqual(['u1', 'org-a']);
    expect(operations.slice(0, 5)).toEqual(['lock', 'count', 'count', 'count', 'reserve']);
  });
});
