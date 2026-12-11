import pg from 'pg';
import { resolveDbConnectionConfig } from '../src/lib/db/connection-config';
import fs from 'fs';
import path from 'path';
import dotenv from 'dotenv';

dotenv.config({ path: path.resolve(process.cwd(), '.env.local') });

async function main() {
  const pool = new pg.Pool(resolveDbConnectionConfig());

  const sqlFile = process.argv[2];
  if (!sqlFile) {
    console.error('Usage: npx tsx scripts/run-migration.ts <path-to-sql>');
    process.exit(1);
  }

  const sql = fs.readFileSync(path.resolve(process.cwd(), sqlFile), 'utf-8');
  console.log(`Running migration: ${sqlFile}`);
  console.log(sql);
  console.log('---');

  try {
    await pool.query(sql);
    console.log('Migration completed successfully.');
  } catch (err) {
    console.error('Migration failed:', err);
    process.exit(1);
  } finally {
    await pool.end();
  }
}

main();
