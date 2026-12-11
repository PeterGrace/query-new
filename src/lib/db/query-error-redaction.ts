import { DrizzleQueryError } from 'drizzle-orm';
import { PgPreparedQuery } from 'drizzle-orm/pg-core';

/**
 * drizzle's DrizzleQueryError quotes the query's params in its message
 * ("Failed query: …\nparams: …"), and its pg cause's `detail` quotes key values
 * ("Key (email)=(…) already exists"). Both reach the server log through any
 * console.error(…, err), and params can hold emails and other personal data.
 *
 * So every query error is redacted where drizzle throws it: params leave the
 * message and stack, and `params` and the cause's value-bearing fields become
 * non-enumerable. console.* and Next's error inspector print only enumerable
 * fields; code can still read them, and `cause`, `cause.code` and
 * `cause.constraint` are untouched for callers that branch on them. A data
 * exception (SQLSTATE class 22) quotes the bad input in its own message
 * (`invalid input syntax for type uuid: "…"`), so that is redacted too.
 */
const REDACTED_PARAMS = 'params: [redacted]';
/** pg DatabaseError fields that can quote row or param values. */
const CAUSE_VALUE_FIELDS = ['detail', 'where', 'internalQuery'] as const;
const redacted = Symbol.for('query.new.queryErrorRedacted');

export function redactQueryError(err: DrizzleQueryError): DrizzleQueryError {
  const marked = err as DrizzleQueryError & { [redacted]?: true };
  if (marked[redacted]) return err;
  const original = err.message;
  const message = `Failed query: ${err.query}\n${REDACTED_PARAMS}`;
  setMessage(err, original, message);
  hide(err, 'params');
  const cause = err.cause;
  if (cause && typeof cause === 'object') {
    for (const field of CAUSE_VALUE_FIELDS) hide(cause, field);
    if (cause instanceof Error && isDataException(cause)) redactQuotedValues(cause);
  }
  Object.defineProperty(err, redacted, { value: true });
  return err;
}

function isDataException(err: Error): boolean {
  const code = (err as { code?: unknown }).code;
  return typeof code === 'string' && code.startsWith('22');
}

function redactQuotedValues(err: Error): void {
  const original = err.message;
  // Postgres doesn't escape quotes inside the quoted input, so everything from
  // the first quote to the last is treated as the input.
  const message = original.replace(/"[\s\S]*"/, '"[redacted]"');
  if (message !== original) setMessage(err, original, message);
}

/** The stack repeats the message; when its header was rewritten, it is rebuilt from the frames alone. */
function setMessage(err: Error, original: string, message: string): void {
  err.message = message;
  if (typeof err.stack !== 'string') return;
  err.stack = err.stack.includes(original)
    ? err.stack.replace(original, message)
    : [`${err.name}: ${message}`, ...err.stack.split('\n').filter((line) => /^\s+at /.test(line))].join('\n');
}

function hide(target: object, key: string): void {
  const desc = Object.getOwnPropertyDescriptor(target, key);
  if (desc?.enumerable && desc.configurable) Object.defineProperty(target, key, { ...desc, enumerable: false });
}

/** Patches drizzle's single throw site (PgPreparedQuery.queryWithCache) once per module instance. */
export function installQueryErrorRedaction(): void {
  const proto = PgPreparedQuery.prototype as unknown as {
    queryWithCache: (...args: unknown[]) => Promise<unknown>;
    [redacted]?: true;
  };
  if (proto[redacted]) return;
  const original = proto.queryWithCache;
  if (typeof original !== 'function') {
    throw new Error('drizzle-orm no longer has PgPreparedQuery.queryWithCache: update src/lib/db/query-error-redaction.ts');
  }
  proto.queryWithCache = async function (this: unknown, ...args: unknown[]) {
    try {
      return await original.apply(this, args);
    } catch (err) {
      throw err instanceof DrizzleQueryError ? redactQueryError(err) : err;
    }
  };
  Object.defineProperty(proto, redacted, { value: true });
}
