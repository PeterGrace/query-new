import { DIALECTS } from '../dialects';
import type { MysqlSettings } from '../settings/mysql';

const qi = (name: string) => DIALECTS.mysql.quoteIdentifier(name);

/**
 * One part of an account name ('qn_reader'@'%') for GRANT and REVOKE: a string
 * literal, back-quoted instead when it holds a backslash, which escapes in a
 * string literal unless sql_mode has NO_BACKSLASH_ESCAPES.
 */
export function mysqlAccountPart(name: string): string {
  return name.includes('\\') ? qi(name) : `'${name.replace(/'/g, "''")}'`;
}

export function mysqlSetupGuide(settings: Partial<MysqlSettings>): string {
  const account = `${mysqlAccountPart(settings.user ?? 'qn_reader')}@'%'`;
  const databases = settings.databases && settings.databases.length > 0 ? settings.databases.map(qi) : ['<database>'];
  const lines = [`CREATE USER ${account} IDENTIFIED BY '...';`, ...databases.map((d) => `GRANT SELECT, SHOW VIEW ON ${d}.* TO ${account};`)];
  return [
    '### Create a read-only user',
    '',
    'Run as an administrator:',
    '',
    '```sql',
    ...lines,
    '```',
    '',
    "The host part `'%'` lets the user sign in from anywhere: restrict it to query.new's egress IP addresses where you can.",
    '',
    'Grant nothing else: no FILE (it lets SELECT ... INTO OUTFILE write files on the server), no PROCESS, no write privileges. "Test connection" checks this.',
    '',
    ...(settings.flavor === 'mariadb'
      ? [
          "query.new limits each statement with max_statement_time. To cap this user's statements whatever the client, also run:",
          '',
          '```sql',
          `ALTER USER ${account} WITH MAX_STATEMENT_TIME 300;`,
          '```',
          '',
        ]
      : []),
    'For a production application database, connect to a read replica, so analysis never competes with the application.',
  ].join('\n');
}
