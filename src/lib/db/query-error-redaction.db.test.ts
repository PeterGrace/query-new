import { inspect } from 'node:util';
import { sql } from 'drizzle-orm';
import { afterAll, describe, expect, it } from 'vitest';

/**
 * Query error redaction (src/lib/db/query-error-redaction.ts) against a real
 * Postgres, through the app's own `db`: the errors pg really raises carry no
 * email into what console.error prints, and keep their code and constraint.
 * Runs only with QUERY_ERROR_DB_TESTS=1 and DATABASE_URL (a migrated database:
 * its one write is rolled back).
 */

const EMAIL = `redaction-${Date.now()}@example.com`;

describe.runIf(process.env.QUERY_ERROR_DB_TESTS === '1')('query error redaction against Postgres', () => {
  afterAll(async () => {
    const { getPool } = await import('./index');
    await getPool().end();
    globalThis._pgPool = undefined;
  });

  it('a unique violation on an email logs neither the param nor the key detail', async () => {
    const { db } = await import('./index');
    const { profiles } = await import('./schema');
    const err = await db
      .transaction(async (tx) => {
        await tx.insert(profiles).values({ email: EMAIL });
        await tx.insert(profiles).values({ email: EMAIL });
      })
      .catch((e: unknown) => e);

    expect(inspect(err, { depth: 10 })).not.toContain(EMAIL);
    const cause = (err as Error).cause as { code?: string; constraint?: string; detail?: string };
    expect(cause.code).toBe('23505');
    expect(cause.constraint).toBe('profiles_email_unique');
    expect(cause.detail).toContain(EMAIL);
  });

  it('a data exception logs no quoted input', async () => {
    const { db } = await import('./index');
    const err = await db.execute(sql`SELECT ${EMAIL}::uuid`).catch((e: unknown) => e);
    expect(inspect(err, { depth: 10 })).not.toContain(EMAIL);
    expect(((err as Error).cause as { code?: string }).code).toBe('22P02');
  });

  it('a data exception whose input contains a quote logs no part of it', async () => {
    const { db } = await import('./index');
    const err = await db.execute(sql`SELECT ${`bad"${EMAIL}`}::uuid`).catch((e: unknown) => e);
    expect(inspect(err, { depth: 10 })).not.toContain(EMAIL);
    expect(((err as Error).cause as { code?: string }).code).toBe('22P02');
  });
});
