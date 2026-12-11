/**
 * One look at the app database when the server starts, so a setup mistake
 * reads as one line saying what to fix, ahead of the stack traces every
 * request then logs. Never throws and isn't awaited: a database that is down
 * at start (an outage, a Postgres still booting) must not hold up or fail the
 * start, and requests reconnect on their own once it answers.
 */

type Env = Record<string, string | undefined>;
type Query = (sql: string) => Promise<{ rows: Array<Record<string, unknown>> }>;

/** A table npm run db:push and db:migrate both create, and sign-in reads first. */
const SCHEMA_PROBE = "select to_regclass('app.org_config_versions') is not null as ready";

const LOCAL_HOSTS = new Set(['localhost', '127.0.0.1', '::1']);

/** Where the app database is configured, as host and port: never the user or password. */
export function appDatabaseAddress(env: Env = process.env): { host: string; port: string } | null {
  const url = env.DATABASE_URL?.trim();
  if (url) {
    try {
      const parsed = new URL(url);
      return { host: decodeURIComponent(parsed.hostname).replace(/^\[|\]$/g, '') || 'localhost', port: parsed.port || '5432' };
    } catch {
      return null;
    }
  }
  return { host: env.DATABASE_HOST?.trim() || 'localhost', port: env.DATABASE_PORT?.trim() || '5432' };
}

function describeAddress(address: { host: string; port: string } | null): string {
  if (!address) return 'DATABASE_URL';
  return address.host.includes(':') ? `[${address.host}]:${address.port}` : `${address.host}:${address.port}`;
}

function errorText(error: unknown): string {
  try {
    if (error instanceof Error) {
      // Node reports a refused or unreachable address on every family it tried as an AggregateError with no message of its own.
      const inner = (error as { errors?: unknown[] }).errors?.[0];
      return error.message || (inner instanceof Error ? inner.message : '');
    }
    return String(error);
  } catch {
    return '';
  }
}

const ANOTHER_POSTGRES = ' Another Postgres may be answering on that port (Homebrew, Postgres.app): stop it, or give the container another port.';

/** What to change, for an error the server sent back (a SQLSTATE code): it was reached. */
function rejectedHint(code: string, message: string, local: boolean): string {
  if (/no encryption/i.test(message)) return 'It requires TLS: set DATABASE_SSL=true.';
  if (/role .* does not exist/i.test(message)) return `That user doesn't exist there: check DATABASE_USER.${local ? ANOTHER_POSTGRES : ''}`;
  if (code === '28P01' || code === '28000') return 'Sign-in refused: check DATABASE_USER and DATABASE_PASSWORD.';
  if (code === '3D000') return `That database doesn't exist: create it, or check DATABASE_NAME.${local ? ANOTHER_POSTGRES : ''}`;
  return message.split('\n')[0].slice(0, 200);
}

/** What to change, for a connection that never got an answer. */
function unreachableHint(code: string | undefined, message: string, local: boolean): string {
  switch (code) {
    case 'ECONNREFUSED':
      return local ? 'Is Postgres running?' : 'Nothing is listening at that host and port.';
    case 'ENOTFOUND':
    case 'EAI_AGAIN':
      return "That host name doesn't resolve: check DATABASE_HOST (or DATABASE_URL).";
    case 'ETIMEDOUT':
      return 'No answer: check the host, the port and any firewall in between.';
  }
  if (/does not support SSL/i.test(message)) return 'It has no TLS: set DATABASE_SSL=false (a local Postgres has none).';
  if (/timeout/i.test(message)) return 'No answer within the connect timeout: check the host, the port and any firewall in between.';
  return message.split('\n')[0].slice(0, 200) || 'Check the host, the port and the network in between.';
}

export type AppDatabaseState = 'ready' | 'misconfigured' | 'unreachable' | 'rejected' | 'no-schema';

export async function checkAppDatabaseAtStartup({
  env = process.env,
  query,
  log = console.error,
}: { env?: Env; query?: Query; log?: (message: string) => void } = {}): Promise<AppDatabaseState> {
  const address = appDatabaseAddress(env);
  const at = describeAddress(address);
  const local = address !== null && LOCAL_HOSTS.has(address.host);
  const setup = local ? ' Setup: README, "Local development".' : '';

  let run: Query;
  try {
    // Loading the pool reads DB_POOL_MAX, DB_RLS and DATABASE_SSL_CA: a bad one is a setting to fix, not an unreachable database.
    run = query ?? (await import('./index').then(({ getPool }) => { const pool = getPool(); return (sql: string) => pool.query(sql); }));
  } catch (error) {
    log(`[db] The app database settings are invalid: ${errorText(error).split('\n')[0].slice(0, 200)}`);
    return 'misconfigured';
  }

  let ready: boolean;
  try {
    const { rows } = await run(SCHEMA_PROBE);
    ready = rows[0]?.ready === true;
  } catch (error) {
    const raw = (error as { code?: unknown } | null)?.code;
    const code = typeof raw === 'string' ? raw : undefined;
    const message = errorText(error);
    // A SQLSTATE (28P01, 3D000, ...): the server answered. No SQLSTATE class starts with E, unlike EPIPE and other errno codes.
    if (code && /^[0-9A-DF-Z][0-9A-Z]{4}$/.test(code)) {
      log(`[db] The app database at ${at} rejected the connection (${code}). ${rejectedHint(code, message, local)}${setup}`);
      return 'rejected';
    }
    log(`[db] Can't reach the app database at ${at}${code ? ` (${code})` : ''}. ${unreachableHint(code, message, local)}${setup}`);
    return 'unreachable';
  }
  if (!ready) {
    log(`[db] The app database at ${at} has no tables yet: run npm run db:push (local development) or npm run db:migrate, then restart.${setup}`);
    return 'no-schema';
  }
  return 'ready';
}
