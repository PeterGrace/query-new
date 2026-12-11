import { MysqlSettingsSchema } from '../settings/mysql.ts';
import { defineConnectionForm, type PastedConnection } from './form.ts';
import { parseUrl, pathDatabase, sslModeOf, withSecret } from './paste.ts';
import { PASSWORD_AUTH, SSL_MODE_LABELS } from './shared.ts';

/** A mysql:// URL (PlanetScale, Aurora, ...) or mariadb:// (flavor MariaDB): host, port, database, user and ssl-mode; the password is the secret. */
export function parseMysqlUrl(pasted: string): PastedConnection | null {
  const url = parseUrl(pasted, ['mysql', 'mariadb']);
  if (!url) return null;
  const database = pathDatabase(url);
  const values = {
    flavor: url.scheme === 'mariadb' ? 'mariadb' : undefined,
    host: url.host,
    port: url.port,
    databases: database ? [database] : undefined,
    user: url.user,
    'ssl.mode': sslModeOf(url, ['disable', 'require', 'verify-full']),
  };
  return withSecret(values, url.password);
}

export const mysqlForm = defineConnectionForm({
  type: 'mysql',
  settingsSchema: MysqlSettingsSchema,
  fields: [
    {
      key: 'flavor',
      label: 'Server',
      kind: 'select',
      optionLabels: { mysql: 'MySQL, Aurora MySQL or PlanetScale', mariadb: 'MariaDB' },
      help: 'Picks the SQL dialect and how the time limit is set.',
    },
    { key: 'host', label: 'Host', kind: 'text', placeholder: 'db.example.com', help: 'Host name or IP address of the server.' },
    { key: 'port', label: 'Port', kind: 'number', placeholder: '3306', help: 'TCP port.' },
    { key: 'databases', label: 'Databases', kind: 'text', placeholder: 'analytics', help: 'Databases the agent may answer from. The first is the connection default.' },
    { key: 'user', label: 'User', kind: 'text', placeholder: 'query_reader', help: 'A read-only user (see the setup guide).' },
    { key: 'ssl.mode', label: 'TLS', kind: 'select', optionLabels: SSL_MODE_LABELS, help: 'Whether to encrypt, and whether to check the certificate.' },
    {
      key: 'ssl.caRef',
      label: 'CA certificate',
      kind: 'secret',
      showWhen: { key: 'ssl.mode', in: ['verify-full'] },
      help: 'The CA certificate (PEM) for a private CA, such as the RDS bundle. Without it the system CAs apply.',
    },
    ...PASSWORD_AUTH,
  ],
  pasteHint: 'A mysql:// or mariadb:// URL, e.g. mysql://user:password@db.example.com:3306/analytics?ssl-mode=REQUIRED',
  parse: parseMysqlUrl,
});
