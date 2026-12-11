import { RedshiftSettingsSchema } from '../settings/redshift.ts';
import { defineConnectionForm, type PastedConnection } from './form.ts';
import { decode, parseUrl, pathDatabase, sslModeOf, withSecret } from './paste.ts';
import { PASSWORD_AUTH, SSL_MODE_LABELS } from './shared.ts';

const REDSHIFT_ENDPOINT = /\.redshift(?:-serverless)?\.amazonaws\.com(?:\.cn)?$/i;

/**
 * A JDBC URL's path and query cut at its properties, AWS's /dev;UID=…;PWD=… or
 * ?UID=…&PWD=…: the path's segments before them, and the properties, keys in lower case.
 */
function splitProperties(tail: string): { path: string[]; properties: Map<string, string> } {
  const [path, ...parts] = tail.split(/[;?&]/);
  const properties = new Map<string, string>();
  for (const part of parts) {
    const eq = part.indexOf('=');
    if (eq > 0) properties.set(decode(part.slice(0, eq)).trim().toLowerCase(), decode(part.slice(eq + 1)));
  }
  return { path: path.split('/').filter(Boolean).map(decode), properties };
}

/**
 * The console's endpoint, a cluster's (name.id.region.redshift.amazonaws.com:5439/dev)
 * or a Serverless workgroup's (….redshift-serverless.amazonaws.com), or a
 * jdbc:redshift:// or postgres:// URL: host, port, database and user (UID); a password (PWD) is the secret.
 * Without a scheme only a Redshift host name is read, so any text isn't an endpoint.
 */
export function parseRedshiftEndpoint(pasted: string): PastedConnection | null {
  const text = pasted.trim();
  const bare = !/^[a-z][a-z0-9+.:-]*:\/\//i.test(text);
  const url = parseUrl(bare ? `redshift://${text}` : text, ['redshift', 'postgres', 'postgresql']);
  if (!url || (bare && !REDSHIFT_ENDPOINT.test(url.host))) return null;
  const { path, properties } = splitProperties(url.tail);
  const values = {
    host: url.host,
    port: url.port,
    database: pathDatabase({ path }),
    user: url.user ?? properties.get('uid') ?? properties.get('user'),
    'ssl.mode': sslModeOf(url, ['require', 'verify-full']),
  };
  return withSecret(values, url.password ?? properties.get('pwd') ?? properties.get('password'));
}

export const redshiftForm = defineConnectionForm({
  type: 'redshift',
  settingsSchema: RedshiftSettingsSchema,
  fields: [
    {
      key: 'host',
      label: 'Endpoint',
      kind: 'text',
      placeholder: 'analytics.abc123xyz.us-east-1.redshift.amazonaws.com',
      help: 'The cluster or Serverless workgroup endpoint, host name only: no port, database or scheme.',
    },
    { key: 'port', label: 'Port', kind: 'number', placeholder: '5439', help: 'TCP port.' },
    { key: 'database', label: 'Database', kind: 'text', placeholder: 'dev', help: 'The database to connect to.' },
    { key: 'user', label: 'User', kind: 'text', placeholder: 'query_reader', help: 'A read-only database user (see the setup guide).' },
    { key: 'schemas', label: 'Schemas', kind: 'text', placeholder: 'public', help: 'Schemas the agent may answer from, external (Spectrum) schemas included. Exact names, in lower case.' },
    { key: 'ssl.mode', label: 'TLS', kind: 'select', optionLabels: SSL_MODE_LABELS, help: 'Redshift always accepts TLS: choose whether the certificate is checked.' },
    {
      key: 'ssl.caRef',
      label: 'CA certificate',
      kind: 'secret',
      showWhen: { key: 'ssl.mode', in: ['verify-full'] },
      help: "A CA certificate (PEM) to verify the server with. Rarely needed: the system CAs cover Redshift's certificates.",
    },
    ...PASSWORD_AUTH,
  ],
  pasteHint: 'The cluster or Serverless endpoint as the console shows it (host:5439/dev), or a jdbc:redshift:// or postgres:// URL',
  parse: parseRedshiftEndpoint,
});
