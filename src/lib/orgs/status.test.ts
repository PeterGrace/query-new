import { PgDialect } from 'drizzle-orm/pg-core';
import { beforeEach, describe, expect, it, vi } from 'vitest';
import { apiTokens, SINGLE_ORG_ID } from '@/lib/db/schema';

const lookups: unknown[] = [];
let orgRows: unknown[] = [];
vi.mock('@/lib/db', () => ({
  db: {
    select: () => ({
      from: () => ({
        where: (cond: unknown) => {
          lookups.push(cond);
          return { limit: async () => orgRows };
        },
      }),
    }),
  },
}));

const { isOrgActive, orgActiveCondition } = await import('./status');

beforeEach(() => {
  lookups.length = 0;
  orgRows = [];
});

describe('isOrgActive', () => {
  it('is true only when the lookup finds the org active', async () => {
    expect(await isOrgActive(SINGLE_ORG_ID)).toBe(false);
    orgRows = [{ id: SINGLE_ORG_ID }];
    expect(await isOrgActive(SINGLE_ORG_ID)).toBe(true);
  });

  it("filters on the org's id and an active status", async () => {
    await isOrgActive(SINGLE_ORG_ID);
    const { sql, params } = new PgDialect().sqlToQuery(lookups[0] as Parameters<PgDialect['sqlToQuery']>[0]);
    expect(sql).toBe('("app"."organizations"."id" = $1 and "app"."organizations"."status" = $2)');
    expect(params).toEqual([SINGLE_ORG_ID, 'active']);
  });
});

describe('orgActiveCondition', () => {
  it("needs the row's org to be active", () => {
    const { sql, params } = new PgDialect().sqlToQuery(orgActiveCondition(apiTokens.orgId));
    expect(sql).toBe(
      `exists (select 1 from "app"."organizations" where "app"."organizations"."id" = "app"."api_tokens"."org_id" and "app"."organizations"."status" = 'active')`,
    );
    expect(params).toEqual([]);
  });
});
