import { z } from 'zod';
import { HostBoundSecretRefSchema, SecretRefSchema } from '../../org-config/secret-ref.ts';
import type { ConnectionSpec } from './spec.ts';

const nonEmpty = z.string().trim().min(1);

/** Why `url` isn't a usable server address, or null when it is. */
function urlProblem(value: string): string | null {
  let url: URL;
  try {
    url = new URL(value);
  } catch {
    return 'url must be a full address such as https://host:8443';
  }
  if (url.protocol !== 'http:' && url.protocol !== 'https:') return 'url must start with http:// or https://';
  if (!url.hostname) return 'url must name a host';
  if (url.username || url.password) return 'url must not hold credentials: set username, and the password as a secret';
  if (url.search || url.hash) return 'url must not hold a query string or fragment';
  // @clickhouse/client reads a path as the database, overriding `databases`.
  if (url.pathname !== '/') return 'url must not have a path: the client would read it as the database (set databases instead)';
  return null;
}

export const ClickHouseSettingsSchema = z
  .strictObject({
    url: nonEmpty
      .superRefine((value, ctx) => {
        const problem = urlProblem(value);
        if (problem) ctx.addIssue({ code: 'custom', message: problem });
      })
      .describe('Address of the HTTP interface: https://<host>:8443 on ClickHouse Cloud, or http(s)://<host>:8123 for a self-hosted server. No credentials or query string.'),
    databases: z
      .array(nonEmpty)
      .min(1)
      .describe('Databases the agent may answer from; listing and describing tables stay inside them. The first is the default for unqualified table names.'),
    username: nonEmpty.describe('User to sign in as: a read-only user (see the setup guide).'),
    auth: z
      .strictObject({
        mode: z.literal('password').describe('Sign in with a password.'),
        // As for postgres.ts: the url is chosen here, and the password goes to it.
        secretRef: HostBoundSecretRefSchema.describe('Secret reference holding the password: "secret:NAME".'),
      })
      .describe('How to sign in.'),
    tls: z
      .strictObject({
        caRef: SecretRefSchema.optional().describe('Secret reference holding the CA certificate (PEM) that signed the server\'s certificate, for a private CA. Without it the system CAs apply.'),
      })
      .optional()
      .describe('TLS to the server, for https:// addresses.'),
    maxBytesToRead: z
      .number()
      .int()
      .min(1)
      .optional()
      .describe('Most bytes one query may read from tables (max_bytes_to_read); larger queries fail. No limit of ours by default; the user\'s settings profile still applies, and its MAX for max_bytes_to_read must allow this value.'),
    maxRowsToRead: z
      .number()
      .int()
      .min(1)
      .optional()
      .describe('Most rows one query may read from tables (max_rows_to_read); larger queries fail. No limit of ours by default; the user\'s settings profile still applies.'),
  })
  .refine((s) => !s.tls?.caRef || /^https:/i.test(s.url), { error: 'tls.caRef is only used with an https:// url', path: ['tls'] });

export type ClickHouseSettings = z.infer<typeof ClickHouseSettingsSchema>;

export const clickHouseConnection = {
  type: 'clickhouse',
  label: 'ClickHouse',
  settingsSchema: ClickHouseSettingsSchema,
  secretRefs: (settings) => ({ password: settings.auth.secretRef, ...(settings.tls?.caRef && { ca: settings.tls.caRef }) }),
  host: (settings) => new URL(settings.url).hostname,
  hostKey: 'url',
} satisfies ConnectionSpec<typeof ClickHouseSettingsSchema>;
