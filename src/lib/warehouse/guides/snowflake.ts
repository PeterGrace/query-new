import { DIALECTS } from '../dialects';
import type { SnowflakeSettings } from '../settings/snowflake';

/** A name as given when Snowflake reads it unquoted the same way (upper case), else quoted. */
function sqlName(name: string): string {
  return /^[A-Z_][A-Z0-9_$]*$/.test(name) ? name : DIALECTS.snowflake.quoteIdentifier(name);
}

export function snowflakeSetupGuide(settings: Partial<SnowflakeSettings>): string {
  const role = sqlName(settings.role ?? 'QUERY_NEW_READER');
  const warehouse = sqlName(settings.warehouse ?? 'QUERY_NEW_WH');
  const user = sqlName(settings.username ?? 'QUERY_NEW_USER');
  const database = settings.database ? sqlName(settings.database) : '<database>';
  const schema = `${database}.${settings.schema ? sqlName(settings.schema) : '<schema>'}`;
  const auth =
    settings.auth?.mode === 'password'
      ? ['  TYPE = LEGACY_SERVICE', "  PASSWORD = '...'"]
      : settings.auth?.mode === 'pat'
        ? ['  TYPE = SERVICE']
        : ['  TYPE = SERVICE', "  RSA_PUBLIC_KEY = 'MIIBIjANBgkqh...'"];
  return [
    '### Create a read-only role and service user',
    '',
    'Run as SECURITYADMIN (or a role that can create roles and users and manage grants):',
    '',
    '```sql',
    `CREATE ROLE IF NOT EXISTS ${role};`,
    `GRANT USAGE ON WAREHOUSE ${warehouse} TO ROLE ${role};`,
    `GRANT USAGE ON DATABASE ${database} TO ROLE ${role};`,
    `GRANT USAGE ON SCHEMA ${schema} TO ROLE ${role};`,
    `GRANT SELECT ON ALL TABLES IN SCHEMA ${schema} TO ROLE ${role};`,
    `GRANT SELECT ON ALL VIEWS IN SCHEMA ${schema} TO ROLE ${role};`,
    `GRANT SELECT ON FUTURE TABLES IN SCHEMA ${schema} TO ROLE ${role};`,
    `GRANT SELECT ON FUTURE VIEWS IN SCHEMA ${schema} TO ROLE ${role};`,
    `CREATE USER IF NOT EXISTS ${user}`,
    ...auth,
    `  DEFAULT_ROLE = ${role}`,
    `  DEFAULT_WAREHOUSE = ${warehouse}`,
    '  DEFAULT_SECONDARY_ROLES = ();',
    `GRANT ROLE ${role} TO USER ${user};`,
    '```',
    '',
    'Repeat the schema grants for every schema the agent answers from, and grant nothing else: no OWNERSHIP, INSERT, CREATE or MODIFY.',
    ...(settings.auth?.mode === 'pat'
      ? ['', `Apply a network policy to ${user} before creating its programmatic access token: Snowflake requires one for a service user's token.`]
      : []),
    '',
    'Key pairs, tokens, network policies and semantic views: docs/SNOWFLAKE_SETUP.md.',
  ].join('\n');
}
