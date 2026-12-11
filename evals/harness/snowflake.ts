import type snowflake from 'snowflake-sdk';
import type { DecryptedCredentials } from '@/types';
import { getOrCreateConnection } from '@/lib/warehouse/adapters/snowflake/session-connection';
import { getDefaultCredentials } from '@/lib/warehouse/adapters/snowflake/resolve';
import { SINGLE_ORG_ID } from '@/lib/db/schema';
import { runQuery } from '@/lib/warehouse/adapters/snowflake/queries';

/**
 * Build Snowflake credentials from the SNOWFLAKE_* env. The harness expects a
 * least-privilege read-only role here. Returns null if SNOWFLAKE_* env is not
 * configured.
 *
 * A self-contained pack's run (EVAL_WAREHOUSE=org-config, set by
 * vitest.eval.config.ts) takes the saved org config's warehouse instead, as the
 * app does; global-setup checked it is the pack's and that it answers.
 */
async function getEvalCredentials(): Promise<DecryptedCredentials | null> {
  if (process.env.EVAL_WAREHOUSE === 'org-config') return getDefaultCredentials(SINGLE_ORG_ID);
  const account = process.env.SNOWFLAKE_ACCOUNT;
  const username = process.env.SNOWFLAKE_USERNAME;
  const token = process.env.SNOWFLAKE_TOKEN;
  const password = process.env.SNOWFLAKE_PASSWORD;

  if (!account || !username || (!token && !password)) {
    return null;
  }

  return {
    account,
    username,
    token,
    password: token ? undefined : password,
    warehouse: process.env.SNOWFLAKE_WAREHOUSE,
    database: process.env.SNOWFLAKE_DATABASE,
    schema: process.env.SNOWFLAKE_SCHEMA,
  };
}

let cached: snowflake.Connection | null | undefined;

/**
 * Get a cached Snowflake connection for the eval suite, or null if no
 * credentials are configured (cases that need Snowflake should skip in that
 * case). Reuses one connection across the whole run via getOrCreateConnection.
 */
export async function getEvalConnection(): Promise<snowflake.Connection | null> {
  if (cached !== undefined) return cached;
  const creds = await getEvalCredentials();
  if (!creds) {
    cached = null;
    return null;
  }
  cached = await getOrCreateConnection('eval-harness', creds);
  return cached;
}

/** Run a trusted reference query and return its rows (read-only enforced upstream). */
export async function runReferenceQuery(
  conn: snowflake.Connection,
  sql: string,
): Promise<Record<string, unknown>[]> {
  const result = await runQuery(conn, sql);
  return result.rows;
}
