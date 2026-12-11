import { DIALECTS } from '../dialects';
import type { MotherDuckSettings } from '../settings/motherduck';

// Quoted only when it has to be, so the guide reads like what people type.
const ident = (name: string) => (/^[A-Za-z_][A-Za-z0-9_]*$/.test(name) ? name : DIALECTS.duckdb.quoteIdentifier(name));

export function motherDuckSetupGuide(settings: Partial<MotherDuckSettings>): string {
  const database = settings.database ?? '<database>';
  const [db, share] = settings.database ? [ident(settings.database), ident(`${settings.database}_share`)] : ['<database>', '<share>'];
  const host = settings.host ?? 'pg.<region>-aws.motherduck.com';
  // The add form passes no secret field: its token field stores the token under the connection's own name.
  const store = settings.auth?.secretRef ? `\`${settings.auth.secretRef}\`` : "this connection's access token";
  return [
    '### Connect MotherDuck with a read scaling token',
    '',
    '1. **A service account (recommended).** Create one for query.new in MotherDuck (organization settings → Service accounts), so the token belongs to no person and sees only what it is given.',
    `2. **The data.** The database must be visible to that account. If another user owns \`${database}\`, share it and attach the share as the service account:`,
    '',
    '   ```sql',
    `   -- as the owner`,
    `   CREATE SHARE ${share} FROM ${db};`,
    `   -- as the service account, with the share URL the statement above returned`,
    `   ATTACH '<share URL>' AS ${db};`,
    '   ```',
    '',
    `3. **A Read Scaling token.** As the service account: Settings → Access tokens → Create token, token type **Read Scaling**. Store it as ${store}.`,
    `4. **The region.** Run \`SELECT * FROM md_user_info();\` in the MotherDuck UI; the host is \`pg.<region>-aws.motherduck.com\` (or \`-azure\`), here \`${host}\`.`,
    `5. **The database.** Set \`database\` to \`${database}\` (not \`md:\`): only that database is attached, so the agent sees one catalog.`,
    '',
    '**Why read scaling:** a read scaling token connects to read-only replicas, so MotherDuck itself refuses writes, and analysis runs apart from your read/write workloads. Replicas are eventually consistent: they can lag the database by a few minutes. A Read/Write token works too (set `auth.tokenKind` to `"read-write"`), but then query.new\'s read-only guard is the only write barrier: Test connection reports the read-only check as unknown, and every connection logs a warning.',
  ].join('\n');
}
