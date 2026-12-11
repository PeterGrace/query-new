import { inspect } from 'node:util';
import { describe, expect, it, vi } from 'vitest';
import { DrizzleQueryError, eq } from 'drizzle-orm';
import { drizzle } from 'drizzle-orm/node-postgres';
import pg from 'pg';
import { profiles } from './schema';
import { installQueryErrorRedaction, redactQueryError } from './query-error-redaction';

/**
 * A failed query's error must not put its params (emails, …) into the server
 * log, and callers must still see the pg error's code and constraint. Runs
 * drizzle's real throw path against a client that fails like pg does.
 */

const EMAIL = 'erased.user@example.com';

function uniqueViolation(): pg.DatabaseError {
  const err = new pg.DatabaseError('duplicate key value violates unique constraint "profiles_email_unique"', 0, 'error');
  err.code = '23505';
  err.constraint = 'profiles_email_unique';
  err.table = 'profiles';
  err.detail = `Key (email)=(${EMAIL}) already exists.`;
  return err;
}

function failingDb(cause: Error = uniqueViolation()) {
  const client = { query: vi.fn().mockRejectedValue(cause) };
  return drizzle(client as unknown as pg.Pool);
}

async function failedSelect(): Promise<DrizzleQueryError> {
  const err = await failingDb()
    .select({ id: profiles.id })
    .from(profiles)
    .where(eq(profiles.email, EMAIL))
    .then(
      () => null,
      (e: unknown) => e,
    );
  expect(err).toBeInstanceOf(DrizzleQueryError);
  return err as DrizzleQueryError;
}

describe('query error redaction', () => {
  installQueryErrorRedaction();

  it('keeps the email out of the message, the stack and what console.error prints', async () => {
    const err = await failedSelect();
    const logged = vi.spyOn(console, 'error').mockImplementation(() => {});
    try {
      console.error('[profiles] lookup failed:', err);
      const printed = inspect(logged.mock.calls[0], { depth: 10 });
      expect(printed).not.toContain(EMAIL);
      expect(printed).toContain('23505');
      expect(printed).toContain('profiles_email_unique');
    } finally {
      logged.mockRestore();
    }
    expect(err.message).not.toContain(EMAIL);
    expect(err.message).toMatch(/^Failed query: select .* from "app"\."profiles"/);
    expect(err.message).toContain('params: [redacted]');
    expect(err.stack).not.toContain(EMAIL);
    expect(String(err)).not.toContain(EMAIL);
    expect(JSON.stringify(err)).not.toContain(EMAIL);
  });

  it('leaves the pg code, constraint and the values readable by callers', async () => {
    const err = await failedSelect();
    const cause = err.cause as pg.DatabaseError;
    expect(cause).toBeInstanceOf(pg.DatabaseError);
    expect(cause.code).toBe('23505');
    expect(cause.constraint).toBe('profiles_email_unique');
    expect(cause.detail).toContain(EMAIL);
    expect(err.params).toEqual([EMAIL]);
  });

  it('redacts the input a data exception quotes, and nothing else', async () => {
    const badUuid = new pg.DatabaseError(`invalid input syntax for type uuid: "${EMAIL}"`, 0, 'error');
    badUuid.code = '22P02';
    const err = await failingDb(badUuid).select({ id: profiles.id }).from(profiles).where(eq(profiles.email, EMAIL)).catch((e: unknown) => e);
    expect(inspect(err, { depth: 10 })).not.toContain(EMAIL);
    expect(badUuid.message).toBe('invalid input syntax for type uuid: "[redacted]"');
    expect(badUuid.code).toBe('22P02');

    // Class 23 messages quote names (constraint, column), not values.
    const unique = uniqueViolation();
    await failingDb(unique).select({ id: profiles.id }).from(profiles).catch(() => {});
    expect(unique.message).toBe('duplicate key value violates unique constraint "profiles_email_unique"');
  });

  it('redacts a quoted input that itself contains quotes', async () => {
    // Postgres quotes the input without escaping its inner quotes.
    for (const input of [`bad"${EMAIL}`, `"${EMAIL}"`, `${EMAIL}"`, `a""b ${EMAIL}`]) {
      const badUuid = new pg.DatabaseError(`invalid input syntax for type uuid: "${input}"`, 0, 'error');
      badUuid.code = '22P02';
      const err = await failingDb(badUuid).select({ id: profiles.id }).from(profiles).catch((e: unknown) => e);
      expect(inspect(err, { depth: 10 })).not.toContain(EMAIL);
      expect(badUuid.message).toBe('invalid input syntax for type uuid: "[redacted]"');
    }
  });

  it('rebuilds a stack whose header no longer quotes the message', () => {
    const err = new DrizzleQueryError('select 1 where email = $1', [EMAIL], uniqueViolation());
    err.stack = `Error: (source-mapped) Failed query\nparams: ${EMAIL}\n    at query (src/lib/x.ts:1:1)`;
    redactQueryError(err);
    expect(err.stack).toBe(`Error: Failed query: select 1 where email = $1\nparams: [redacted]\n    at query (src/lib/x.ts:1:1)`);
  });

  it('is idempotent', async () => {
    installQueryErrorRedaction();
    const err = await failedSelect();
    const message = err.message;
    expect(redactQueryError(err).message).toBe(message);
    expect(message.match(/params: \[redacted\]/g)).toHaveLength(1);
  });
});
