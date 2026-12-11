import pg from 'pg';
import { resolveDbConnectionConfig } from '../src/lib/db/connection-config';
import dotenv from 'dotenv';
import path from 'path';

dotenv.config({ path: path.resolve(process.cwd(), '.env.local') });

async function main() {
  const pool = new pg.Pool(resolveDbConnectionConfig());

  const backup = await pool.query(
    `SELECT
       (SELECT COUNT(*) FROM app.dashboards) AS d_live,
       (SELECT COUNT(*) FROM app.dashboards_copy) AS d_copy,
       (SELECT COUNT(*) FROM app.dashboard_widgets) AS w_live,
       (SELECT COUNT(*) FROM app.dashboard_widgets_copy) AS w_copy`,
  );
  console.log('backup:', backup.rows[0]);

  const versions = await pool.query(
    `SELECT
       (SELECT COUNT(*) FROM app.dashboards) AS dashboards,
       (SELECT COUNT(*) FROM app.dashboard_versions) AS versions,
       (SELECT COUNT(*) FROM app.dashboard_versions WHERE version_number = 1 AND author_kind = 'baseline') AS baselines`,
  );
  console.log('versions:', versions.rows[0]);

  await pool.end();
}

main().catch((e) => {
  console.error(e);
  process.exit(1);
});
