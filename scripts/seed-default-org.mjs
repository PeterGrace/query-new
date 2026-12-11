// Runs before `drizzle-kit push` (npm run db:push). Every org_id column
// defaults to the single-tenant org and references organizations, but push
// builds tables from schema.ts and never runs migration SQL, so that org's row
// would be missing: inserts fail their foreign key, and pushing onto a database
// that already has rows fails validating it. This applies 0058's organizations
// table and seed row (the same SQL, idempotent) first. db:migrate doesn't need it.
import fs from 'fs';
import path from 'path';
import { fileURLToPath } from 'url';
import { resolveConnectionConfig, splitStatements } from './migrate.mjs';

const MIGRATION = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '../drizzle/0058_org_tenancy.sql');

/** 0058's statements that create organizations and seed the single-tenant org. */
export function seedStatements(sql = fs.readFileSync(MIGRATION, 'utf8')) {
  const wanted = splitStatements(sql).filter(
    (s) => s.includes('CREATE TABLE IF NOT EXISTS "app"."organizations"') || s.includes('INSERT INTO "app"."organizations"'),
  );
  if (wanted.length !== 2) throw new Error('seed-default-org: expected the organizations table and seed row in 0058');
  return ['CREATE SCHEMA IF NOT EXISTS "app"', ...wanted];
}

async function main() {
  const { config } = await import('dotenv');
  config({ path: path.resolve(process.cwd(), '.env.local'), quiet: true });
  const { default: pg } = await import('pg');
  const client = new pg.Client(resolveConnectionConfig());
  await client.connect();
  try {
    for (const statement of seedStatements()) await client.query(statement);
    console.log('Default organization ready.');
  } finally {
    await client.end();
  }
}

const isMain = process.argv[1] && path.resolve(process.argv[1]) === fileURLToPath(import.meta.url);
if (isMain) {
  main().catch((err) => {
    console.error('seed-default-org failed:', err.message);
    process.exit(1);
  });
}
