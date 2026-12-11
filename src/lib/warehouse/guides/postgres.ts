import { DIALECTS } from '../dialects';
import type { PostgresSettings } from '../settings/postgres';

const q = (name: string) => DIALECTS.postgres.quoteIdentifier(name);

export function postgresSetupGuide(settings: Partial<PostgresSettings>): string {
  const user = q(settings.user ?? 'qn_reader');
  const database = settings.database ? q(settings.database) : '<database>';
  const schemas = settings.schemas && settings.schemas.length > 0 ? settings.schemas.map(q) : ['<schema>'];
  const lines = [
    `CREATE ROLE ${user} LOGIN PASSWORD '...';`,
    `GRANT CONNECT ON DATABASE ${database} TO ${user};`,
    ...schemas.flatMap((schema) => [
      `GRANT USAGE ON SCHEMA ${schema} TO ${user};`,
      `GRANT SELECT ON ALL TABLES IN SCHEMA ${schema} TO ${user};`,
      `ALTER DEFAULT PRIVILEGES IN SCHEMA ${schema} GRANT SELECT ON TABLES TO ${user};`,
    ]),
    `ALTER ROLE ${user} SET default_transaction_read_only = on;`,
  ];
  return [
    '### Create a read-only role',
    '',
    'Run as a superuser or the owner of the schemas:',
    '',
    '```sql',
    ...lines,
    '```',
    '',
    'ALTER DEFAULT PRIVILEGES covers tables created later by the role that runs it; run it as the role that creates the tables (or add `FOR ROLE <owner>`).',
    '',
    'The role can still create temporary tables through PUBLIC, as every role can by default. Queries from query.new can\'t: the read-only guard and the read-only transaction refuse them. Revoking TEMP from PUBLIC isn\'t needed, and would stop other roles\' temporary-table work.',
    '',
    'For a production application database, connect to a read replica, so analysis never competes with the application.',
  ].join('\n');
}
