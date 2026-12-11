import { config } from 'dotenv';
import { defineConfig } from 'drizzle-kit';
import { resolveDbConnectionConfig } from './src/lib/db/connection-config';

config({ path: '.env.local' });

function dbCredentials() {
  const { connectionString, ssl, ...discrete } = resolveDbConnectionConfig();
  if (!connectionString) {
    return { ...discrete, host: discrete.host!, database: discrete.database!, ssl };
  }
  // drizzle-kit ignores `ssl` when given `url`, so split the URL to keep
  // certificate verification. Query params (sslmode, ...) are not carried over.
  const url = new URL(connectionString);
  return {
    host: decodeURIComponent(url.hostname),
    port: Number(url.port || 5432),
    user: decodeURIComponent(url.username),
    password: decodeURIComponent(url.password),
    database: decodeURIComponent(url.pathname.slice(1)),
    ssl,
  };
}

export default defineConfig({
  schema: './src/lib/db/schema.ts',
  out: './drizzle',
  dialect: 'postgresql',
  schemaFilter: ['app'],
  dbCredentials: dbCredentials(),
});
