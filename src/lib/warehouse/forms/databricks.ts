import { DatabricksSettingsSchema } from '../settings/databricks.ts';
import { defineConnectionForm, type PastedConnection } from './form.ts';
import { withSecret } from './paste.ts';

// jdbc:databricks://<host>[:port][/schema];key=value;… (jdbc:spark:// from the legacy Simba driver).
const JDBC_URL = /^jdbc:(?:databricks|spark):\/\/([^:/;?\s]+)(?::\d+)?[^;]*((?:;[^;]*)*)$/i;

/** A JDBC URL's ;key=value properties, keys in lower case. A value keeps any "=" after the first. */
function jdbcProperties(list: string): Map<string, string> {
  const properties = new Map<string, string>();
  for (const part of list.split(';')) {
    const eq = part.indexOf('=');
    if (eq > 0) properties.set(part.slice(0, eq).trim().toLowerCase(), part.slice(eq + 1).trim());
  }
  return properties;
}

/**
 * A SQL warehouse's HTTP path (/sql/1.0/warehouses/<id>) or JDBC URL, both from
 * its Connection details tab. The JDBC URL also gives the host, ConnCatalog and
 * ConnSchema, and the sign-in: a token (AuthMech=3, PWD) or a service principal
 * (AuthMech=11 with Auth_Flow=1, OAuth2ClientId, OAuth2Secret), whose token or secret is the
 * secret. AuthMech=11's other flows (browser sign-in, token passthrough) leave the mode unset.
 */
export function parseDatabricksConnection(pasted: string): PastedConnection | null {
  const text = pasted.trim();
  // Any /sql/ path: the settings' own check names a cluster's (/sql/protocolv1/…) for what it is.
  if (/^\/sql\/\S+$/.test(text)) return { values: { httpPath: text } };
  const match = JDBC_URL.exec(text);
  if (!match) return null;
  const properties = jdbcProperties(match[2]);
  const authMech = properties.get('authmech');
  const oauth = authMech === '11' && properties.get('auth_flow') === '1';
  const pat = authMech === '3' || (authMech !== '11' && properties.has('pwd'));
  const schema = properties.get('connschema');
  const values = {
    host: match[1],
    httpPath: properties.get('httppath'),
    catalog: properties.get('conncatalog'),
    schemas: schema ? [schema] : undefined,
    'auth.mode': oauth ? 'oauth-m2m' : pat ? 'pat' : undefined,
    'auth.clientId': oauth ? properties.get('oauth2clientid') : undefined,
  };
  return withSecret(values, oauth ? properties.get('oauth2secret') : pat ? properties.get('pwd') : undefined);
}

export const databricksForm = defineConnectionForm({
  type: 'databricks',
  settingsSchema: DatabricksSettingsSchema,
  fields: [
    { key: 'host', label: 'Workspace host', kind: 'text', placeholder: 'dbc-1234abcd-5678.cloud.databricks.com', help: 'The workspace host name, without https:// or a path.' },
    {
      key: 'httpPath',
      label: 'HTTP path',
      kind: 'text',
      placeholder: '/sql/1.0/warehouses/1234567890abcdef',
      help: "The SQL warehouse's HTTP path, from its Connection details tab.",
    },
    { key: 'catalog', label: 'Catalog', kind: 'text', placeholder: 'main', help: 'The Unity Catalog catalog the agent answers from.' },
    { key: 'schemas', label: 'Schemas', kind: 'text', placeholder: 'analytics', help: 'Schemas in the catalog the agent may answer from, in lower case.' },
    {
      key: 'auth.mode',
      label: 'Sign in with',
      kind: 'select',
      optionLabels: { pat: 'Personal access token', 'oauth-m2m': 'Service principal (OAuth, recommended)' },
      help: 'How the connection signs in.',
    },
    { key: 'auth.clientId', label: 'Client id', kind: 'text', placeholder: '00000000-0000-0000-0000-000000000000', help: "The service principal's application id." },
    { key: 'auth.secretRef', label: 'Token or OAuth secret', kind: 'secret', help: 'The personal access token, or the OAuth secret created for the service principal.' },
  ],
  pasteHint: "The warehouse's JDBC URL or HTTP path, from its Connection details tab",
  parse: parseDatabricksConnection,
});
