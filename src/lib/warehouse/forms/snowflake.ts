import { SnowflakeSettingsSchema } from '../settings/snowflake.ts';
import { defineConnectionForm, type PastedConnection } from './form.ts';
import { parseUrl } from './paste.ts';

// The settings refuse a URL (SnowflakeSettingsSchema); a pasted hostname gets a plain answer here.
const SNOWFLAKE_HOST = /(^|\.)snowflakecomputing(\.|$)/i;

/** The account as the forms accept it: the settings' rule, plus no ".snowflakecomputing.com". */
export const SnowflakeAccountFormSchema = SnowflakeSettingsSchema.shape.account
  .refine((account) => !SNOWFLAKE_HOST.test(account), 'Use the account identifier without ".snowflakecomputing.com".');

const ACCOUNT_HOST = /^(.+)\.snowflakecomputing\.(?:com|cn)$/i;

/**
 * An account URL, https://<account>.snowflakecomputing.com (scheme and path
 * optional, jdbc:snowflake:// too): the account identifier is the host before
 * ".snowflakecomputing.com", which the account field refuses as typed.
 */
export function parseSnowflakeAccountUrl(pasted: string): PastedConnection | null {
  const text = pasted.trim();
  const url = parseUrl(/^[a-z][a-z0-9+.:-]*:\/\//i.test(text) ? text : `https://${text}`, ['https', 'snowflake']);
  const account = url && ACCOUNT_HOST.exec(url.host)?.[1];
  return account ? { values: { account } } : null;
}

export const snowflakeForm = defineConnectionForm({
  type: 'snowflake',
  settingsSchema: SnowflakeSettingsSchema,
  schema: SnowflakeSettingsSchema.extend({ account: SnowflakeAccountFormSchema }),
  fields: [
    { key: 'account', label: 'Account', kind: 'text', placeholder: 'orgname-accountname', help: 'The account identifier, e.g. acme-xy12345 or xy12345.us-east-1, not the URL.' },
    { key: 'username', label: 'User', kind: 'text', placeholder: 'SVC_QUERY', help: 'The service user queries run as.' },
    { key: 'role', label: 'Role', kind: 'text', placeholder: "Unset: the user's default role", help: "The role the connection uses. Leave empty for the user's default role." },
    { key: 'warehouse', label: 'Warehouse', kind: 'text', placeholder: 'ANALYTICS_WH', help: 'The virtual warehouse queries run on.' },
    { key: 'database', label: 'Database', kind: 'text', placeholder: 'ANALYTICS', help: 'The default database.' },
    { key: 'schema', label: 'Schema', kind: 'text', placeholder: 'MARTS', help: 'The default schema.' },
    {
      key: 'auth.mode',
      label: 'Sign in with',
      kind: 'select',
      optionLabels: { pat: 'Programmatic access token', password: 'Password', keypair: 'Key pair (RSA private key)' },
      help: 'How the user signs in.',
    },
    { key: 'auth.secretRef', label: 'Token, password or private key', kind: 'secret', help: 'The token, the password, or the PEM private key, for the mode above.' },
    {
      key: 'auth.privateKeyPassphraseRef',
      label: 'Private key passphrase',
      kind: 'secret',
      showWhen: { key: 'auth.mode', in: ['keypair'] },
      help: 'Only for an encrypted private key.',
    },
    { key: 'runAs', label: 'Queries run as', kind: 'select', optionLabels: { service: 'The user above' }, help: 'Every query runs as the user above, whoever asks.' },
  ],
  pasteHint: 'The account URL, https://<account>.snowflakecomputing.com, or a jdbc:snowflake:// URL',
  parse: parseSnowflakeAccountUrl,
});
