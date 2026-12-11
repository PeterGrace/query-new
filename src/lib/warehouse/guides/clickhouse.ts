import { DIALECTS } from '../dialects';
import type { ClickHouseSettings } from '../settings/clickhouse';

/**
 * The longest a call may run, in seconds: the MAX the setup guide's profile
 * puts on max_execution_time. A longer limit sent per request would break that
 * constraint on every query, so a call's limit is cut to this (and to a lower
 * MAX the profile has, ClickHouseSession.limitMs).
 */
export const MAX_EXECUTION_TIME_S = 300;

/** The setup guide profile's max_bytes_to_read (100 GB), raised to a configured maxBytesToRead. */
const DEFAULT_MAX_BYTES_TO_READ = 100_000_000_000;

/** A name as written in GRANT statements: bare when it can be, else back-quoted. */
export function sqlName(name: string): string {
  return /^[A-Za-z_][A-Za-z0-9_]*$/.test(name) ? name : DIALECTS.clickhouse.quoteIdentifier(name);
}

export function clickHouseSetupGuide(settings: Partial<ClickHouseSettings>): string {
  const user = sqlName(settings.username ?? 'qn_reader');
  const databases = settings.databases && settings.databases.length > 0 ? settings.databases.map(sqlName) : ['<database>'];
  // query.new sends max_bytes_to_read per request when it is set: the MAX must allow it.
  const maxBytes = Math.max(DEFAULT_MAX_BYTES_TO_READ, settings.maxBytesToRead ?? 0);
  return [
    '### Create a read-only user',
    '',
    'Run as an admin (on ClickHouse Cloud, the default user in the SQL console):',
    '',
    '```sql',
    'CREATE SETTINGS PROFILE qn_profile SETTINGS',
    `  max_execution_time = 60 MIN 1 MAX ${MAX_EXECUTION_TIME_S},`,
    '  max_result_rows = 100001 MIN 1 MAX 100001,',
    `  max_bytes_to_read = ${DEFAULT_MAX_BYTES_TO_READ} MIN 1 MAX ${maxBytes},`,
    "  result_overflow_mode = 'throw' CONST;",
    `CREATE USER ${user} IDENTIFIED BY '...' SETTINGS PROFILE 'qn_profile';`,
    ...databases.map((db) => `GRANT SELECT ON ${db}.* TO ${user};`),
    '```',
    '',
    'Grant nothing else: no INSERT, ALTER, CREATE or DROP, and no SOURCES (url, file, remote, s3), so table functions that reach files or other servers stay refused.',
    '',
    'Each limit needs `MIN 1` as well as `MAX`: for these settings 0 means unlimited, and a constraint with only `MAX` lets a query set 0.',
    '',
    `query.new sends its own time limit with each query: at most ${MAX_EXECUTION_TIME_S} seconds, and never more than the profile's \`MAX\` for \`max_execution_time\`, which it reads once per connection. That \`MAX\` is how you cap how long query.new's queries run: lower it to cap them. The default (60 above) is no cap, since query.new's own limit replaces it. Under a \`CONST\` constraint query.new sends no time limit, and the profile's fixed value is the limit.`,
    '',
    `query.new also sends maxBytesToRead / maxRowsToRead with each query when they are set in the connection settings. If you lower their \`MAX\` below what query.new sends, every query fails with a settings-constraint error; "Test connection" checks this.`,
    '',
    "`max_result_rows` is a backstop above the most rows query.new asks for: 100,000 for a CSV download, plus one row to tell whether there were more. With `'throw'`, a lower value makes those downloads fail.",
    '',
    "query.new also sends `'throw'` for every `*_overflow_mode` setting, so a query over a limit fails instead of returning a partial result. Don't hold any of them at `'break'` (or `'any'`) with a `CONST` or `READONLY` constraint: every query would then fail.",
    '',
    "Leave `readonly` out of the profile: query.new sends `readonly = 1` with every query, together with its own time limit and number formats, so they travel in the same request and the query can't change them. A profile with `readonly = 1` refuses those per-request settings (query.new then runs without them, with less exact numbers); never use `readonly = 2`, which lets a query change its own limits.",
  ].join('\n');
}
