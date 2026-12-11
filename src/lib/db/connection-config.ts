import { readFileSync } from 'node:fs';
import type { ConnectionOptions } from 'node:tls';

// scripts/migrate.mjs ships alone into the image and cannot import this file;
// it carries a copy of this logic (resolveConnectionConfig). Keep both in sync.

export interface DbConnectionConfig {
  connectionString?: string;
  host?: string;
  port?: number;
  user?: string;
  password?: string;
  database?: string;
  ssl: false | ConnectionOptions;
}

type Env = Record<string, string | undefined>;

interface ResolveOptions {
  readFile?: (path: string) => string;
  warn?: (message: string) => void;
}

let warnedInsecure = false;
function warnOnce(message: string): void {
  if (warnedInsecure) return;
  warnedInsecure = true;
  console.warn(message);
}

/**
 * Fails the start when no app database is configured: neither DATABASE_URL nor
 * DATABASE_HOST. Unset, pg would fall back to PGHOST or localhost:5432 as the OS
 * user, so a checkout started without .env.local came up, then failed every
 * request on a database nobody chose. scripts/migrate.mjs already refuses this.
 */
export function assertAppDatabaseConfigured(env: Env = process.env): void {
  if (env.DATABASE_URL?.trim() || env.DATABASE_HOST?.trim()) return;
  throw new Error(
    'No app database configured: set DATABASE_URL, or DATABASE_HOST with DATABASE_USER, DATABASE_PASSWORD and DATABASE_NAME. ' +
      'For npm run dev, put them in .env.local (README, "Local development"); selfhost/docker-compose.yml runs Postgres for you.',
  );
}

/**
 * pg connection fields for the app database. DATABASE_URL wins over the
 * discrete DATABASE_* vars; ssl params inside the URL (sslmode, sslrootcert)
 * override the `ssl` object built here, as node-postgres merges them on top.
 */
export function resolveDbConnectionConfig(
  env: Env = process.env,
  { readFile = (path) => readFileSync(path, 'utf8'), warn = warnOnce }: ResolveOptions = {},
): DbConnectionConfig {
  const connection: Omit<DbConnectionConfig, 'ssl'> = env.DATABASE_URL
    ? { connectionString: env.DATABASE_URL }
    : {
        host: env.DATABASE_HOST,
        port: Number(env.DATABASE_PORT || 5432),
        user: env.DATABASE_USER,
        password: env.DATABASE_PASSWORD,
        database: env.DATABASE_NAME,
      };

  if (env.DATABASE_SSL !== 'true') return { ...connection, ssl: false };

  const rejectUnauthorized = env.DATABASE_SSL_REJECT_UNAUTHORIZED !== 'false';
  if (!rejectUnauthorized) {
    warn(
      '[db] DATABASE_SSL_REJECT_UNAUTHORIZED=false: the database TLS certificate is NOT verified. ' +
        'Set DATABASE_SSL_CA instead.',
    );
  }

  const caPath = env.DATABASE_SSL_CA;
  let ca: string | undefined;
  if (caPath) {
    try {
      ca = readFile(caPath);
    } catch (error) {
      throw new Error(`DATABASE_SSL_CA: cannot read ${caPath}: ${error instanceof Error ? error.message : String(error)}`);
    }
  }

  return { ...connection, ssl: ca ? { rejectUnauthorized, ca } : { rejectUnauthorized } };
}
