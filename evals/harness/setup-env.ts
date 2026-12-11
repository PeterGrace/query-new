// Runs (as a vitest setupFile) before each eval test file is imported, so
// process.env is populated before `@/lib/db` evaluates getPool() at module load.
import { config } from 'dotenv';
import path from 'node:path';
import { collectMode } from './collect';

// Not in collect mode: the catalog is built from the env catalog-gen.ts sets alone.
if (!collectMode()) config({ path: path.join(process.cwd(), '.env.local') });

// The cases run the real app against a real database, LISTEN connection
// included; src/lib/db/pg-notify.ts refuses to open it under vitest otherwise.
process.env.PG_NOTIFY_IN_VITEST = '1';
