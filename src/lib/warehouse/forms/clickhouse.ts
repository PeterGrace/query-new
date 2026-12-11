import { ClickHouseSettingsSchema } from '../settings/clickhouse.ts';
import { defineConnectionForm, type PastedConnection } from './form.ts';
import { parseUrl, pathDatabase, withSecret } from './paste.ts';
import { PASSWORD_AUTH } from './shared.ts';

/**
 * ?database='s value cut at its first ";": URLSearchParams splits only on "&", so
 * JDBC-style properties after the name (?database=analytics;password=…) stay in it.
 * The name passes pathDatabase's check, and a password property (any case) is returned for the secret.
 */
function databaseParam(value: string): { database?: string; password?: string } {
  const [name, ...properties] = value.split(';');
  let password: string | undefined;
  for (const part of properties) {
    const eq = part.indexOf('=');
    if (eq > 0 && part.slice(0, eq).trim().toLowerCase() === 'password') password = part.slice(eq + 1);
  }
  return { database: pathDatabase({ path: [name] }), password };
}

/**
 * An http(s):// address of the HTTP interface (ClickHouse Cloud's https://host:8443):
 * the url as the settings take it, scheme, host and port only. Credentials in it fill
 * the user and the secret, and a database in the path or ?database= fills databases.
 */
export function parseClickHouseUrl(pasted: string): PastedConnection | null {
  const url = parseUrl(pasted, ['https', 'http']);
  if (!url) return null;
  const param = databaseParam(url.params.get('database') ?? '');
  const database = pathDatabase(url) ?? param.database;
  const values = { url: `${url.scheme}://${url.host}${url.port ? `:${url.port}` : ''}`, username: url.user, databases: database ? [database] : undefined };
  return withSecret(values, url.password ?? param.password);
}

export const clickHouseForm = defineConnectionForm({
  type: 'clickhouse',
  settingsSchema: ClickHouseSettingsSchema,
  fields: [
    {
      key: 'url',
      label: 'URL',
      kind: 'text',
      placeholder: 'https://abc123.us-east-1.aws.clickhouse.cloud:8443',
      help: 'The HTTP interface: https://<host>:8443 on ClickHouse Cloud, http(s)://<host>:8123 self-hosted. No credentials, path or query string.',
    },
    { key: 'databases', label: 'Databases', kind: 'text', placeholder: 'analytics', help: 'Databases the agent may answer from. The first is the default for unqualified table names.' },
    { key: 'username', label: 'User', kind: 'text', placeholder: 'query_reader', help: 'A read-only user (see the setup guide).' },
    ...PASSWORD_AUTH,
    { key: 'tls.caRef', label: 'CA certificate', kind: 'secret', help: "For https:// only: the CA certificate (PEM) for a private CA. Without it the system CAs apply." },
    { key: 'maxBytesToRead', label: 'Most bytes read per query', kind: 'number', help: 'Queries that read more fail (max_bytes_to_read). Empty: no limit of ours.' },
    { key: 'maxRowsToRead', label: 'Most rows read per query', kind: 'number', help: 'Queries that read more fail (max_rows_to_read). Empty: no limit of ours.' },
  ],
  pasteHint: 'The HTTP interface address, e.g. https://abc123.us-east-1.aws.clickhouse.cloud:8443, with user:password@ or a database path if you have them',
  parse: parseClickHouseUrl,
});
