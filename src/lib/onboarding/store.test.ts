import { PgDialect } from 'drizzle-orm/pg-core';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';

const ORG = 'org-a';

// Over a fake database that records each statement (conditions rendered to SQL
// by Drizzle's dialect), like src/lib/roles/members.test.ts: this checks which
// statements are issued, not Postgres.

type Query = Parameters<PgDialect['sqlToQuery']>[0];
const dialect = new PgDialect();
let steps: { kind: 'update' | 'select'; values?: Record<string, unknown>; sql?: string; params?: unknown[] }[] = [];
/** What a select returns, and the condition of the last one. */
let selected: unknown[] = [];
let selectWhere: { sql: string; params: unknown[] } | null = null;

const rows = (value: unknown[]) => ({
  limit: async () => value,
  orderBy: () => ({ limit: async () => value }),
  then: (ok: (v: unknown[]) => unknown) => ok(value),
});
const fakeDb = {
  update: () => ({
    set: (values: Record<string, unknown>) => ({
      where: async (cond: Query) => {
        steps.push({ kind: 'update', values, ...dialect.sqlToQuery(cond) });
      },
    }),
  }),
  select: () => ({
    from: () => {
      steps.push({ kind: 'select' });
      return {
        ...rows(selected),
        where: (cond: Query) => {
          selectWhere = dialect.sqlToQuery(cond);
          return rows(selected);
        },
      };
    },
  }),
};
vi.mock('@/lib/db', () => ({ db: fakeDb }));

const { getDraft, hasAppliedDraft, listDrafts, STALE_DRAFT_MS } = await import('./store');

const NOW = new Date('2026-11-02T12:00:00Z');

beforeEach(() => {
  steps = [];
  selected = [];
  selectWhere = null;
  vi.useFakeTimers({ toFake: ['Date'], now: NOW });
});
afterEach(() => {
  vi.useRealTimers();
});

describe('onboarding draft store', () => {
  it.each([
    ['getDraft', () => getDraft(ORG, '0b6f7c1e-3f5a-4c1e-9a7d-2b1c3d4e5f60')],
    ['listDrafts', () => listDrafts(ORG)],
  ])('%s fails running drafts gone stale before reading, so a dead one is not shown as running', async (_name, read) => {
    await read();
    expect(steps.map((s) => s.kind)).toEqual(['update', 'select']);
    const [update] = steps;
    expect(update.values).toMatchObject({ status: 'failed', error: expect.stringContaining('Interrupted') });
    expect(update.sql).toBe('("app"."org_config_drafts"."status" = $1 and "app"."org_config_drafts"."updated_at" < $2)');
    expect(update.params?.[0]).toBe('running');
    expect(new Date(update.params?.[1] as string).getTime()).toBe(NOW.getTime() - STALE_DRAFT_MS);
  });

  it('hasAppliedDraft looks for an applied draft', async () => {
    expect(await hasAppliedDraft(ORG)).toBe(false);
    expect(selectWhere).toMatchObject({ sql: '("app"."org_config_drafts"."org_id" = $1 and "app"."org_config_drafts"."status" = $2)', params: [ORG, 'applied'] });
    selected = [{ id: 'd1' }];
    expect(await hasAppliedDraft(ORG)).toBe(true);
  });
});
