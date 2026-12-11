import { DIALECTS } from '../dialects';
import type { RedshiftSettings } from '../settings/redshift';

const q = (name: string) => DIALECTS.redshift.quoteIdentifier(name);

export function redshiftSetupGuide(settings: Partial<RedshiftSettings>): string {
  const user = q(settings.user ?? 'qn_reader');
  const schemas = settings.schemas && settings.schemas.length > 0 ? settings.schemas.map(q) : ['<schema>'];
  const lines = [
    `CREATE USER ${user} PASSWORD '...';`,
    ...schemas.flatMap((schema) => [
      `GRANT USAGE ON SCHEMA ${schema} TO ${user};`,
      `GRANT SELECT ON ALL TABLES IN SCHEMA ${schema} TO ${user};`,
      `ALTER DEFAULT PRIVILEGES IN SCHEMA ${schema} GRANT SELECT ON TABLES TO ${user};`,
    ]),
    // PUBLIC has CREATE on schema public by default, and test() fails on it.
    ...(settings.schemas?.includes('public') ? ['REVOKE CREATE ON SCHEMA public FROM PUBLIC;'] : []),
  ];
  return [
    '### Create a read-only user',
    '',
    'Run as a superuser or the owner of the schemas, in the query editor or any SQL client:',
    '',
    '```sql',
    ...lines,
    '```',
    '',
    'Redshift passwords are 8 to 64 characters with an upper-case letter, a lower-case letter and a digit.',
    '',
    'ALTER DEFAULT PRIVILEGES covers tables created later by the user that runs it; run it as the user that creates the tables (or add `FOR USER <owner>`). For an external (Spectrum) schema, USAGE on the schema is the grant; its data access comes from the schema\'s IAM role.',
    '',
    'Every user can create objects in schema `public` through PUBLIC by default. If the agent reads from `public`, revoke that (`REVOKE CREATE ON SCHEMA public FROM PUBLIC;`) and grant CREATE back to the users that create tables there.',
    '',
    'Keep TEMP: every user has it through PUBLIC, Redshift Spectrum queries need it, and revoking it from PUBLIC would stop other users\' temporary-table work. query.new\'s read-only guard refuses CREATE and SELECT INTO, so the agent can\'t create temporary tables with it.',
    '',
    'query.new does not yet run Redshift queries in read-only transactions, so these grants are what keeps it read-only.',
    '',
    '### Network',
    '',
    'Use the endpoint host from the console: a provisioned cluster\'s ends in `.redshift.amazonaws.com`, a Serverless workgroup\'s in `.redshift-serverless.amazonaws.com`. The cluster or workgroup must be publicly accessible (or reachable from this server through your network), and its VPC security group must allow this server\'s IP address on the port (default 5439). A paused cluster doesn\'t answer.',
    '',
    'Signing in with IAM, or through the Redshift Data API without a network path, comes in a later version.',
  ].join('\n');
}
