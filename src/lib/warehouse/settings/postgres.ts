import { z } from 'zod';
import { HostBoundSecretRefSchema, SecretRefSchema } from '../../org-config/secret-ref.ts';
import { ServerHostSchema, StoredServerHostSchema } from './host.ts';
import type { ConnectionSpec } from './spec.ts';

const nonEmpty = z.string().trim().min(1);

export const PostgresSettingsSchema = z.strictObject({
  host: ServerHostSchema.describe('Host name or IP address of the server, e.g. db.example.com: no scheme, port or path.'),
  port: z.number().int().min(1).max(65535).default(5432).describe('TCP port. Default 5432.'),
  database: nonEmpty.describe('Database to connect to.'),
  user: nonEmpty.describe('Login role to sign in as: a read-only role (see the setup guide).'),
  schemas: z
    .array(nonEmpty)
    .min(1)
    .describe('Schemas the agent may answer from; listing and describing tables stay inside them. Exact names: Postgres folds unquoted names to lower case.'),
  ssl: z
    .strictObject({
      mode: z
        .enum(['disable', 'require', 'verify-full'])
        .default('verify-full')
        .describe('"disable": no TLS. "require": encrypted, but the certificate is not checked. "verify-full" (default): encrypted, with the certificate checked against the CA and the host name.'),
      caRef: SecretRefSchema.optional().describe('Secret reference holding the CA certificate (PEM) to verify the server with, for a private CA such as the RDS bundle. Only with verify-full; without it the system CAs apply.'),
    })
    .refine((ssl) => !ssl.caRef || ssl.mode === 'verify-full', { error: 'caRef is only used with mode "verify-full"' })
    .default({ mode: 'verify-full' })
    .describe('TLS to the server.'),
  auth: z
    .strictObject({
      mode: z.literal('password').describe('Sign in with a password.'),
      // As for llm.baseUrl (org-config/schema.ts): the host is chosen here, and a server can ask for the password in clear text.
      secretRef: HostBoundSecretRefSchema.describe('Secret reference holding the password: "secret:NAME".'),
    })
    .describe('How to sign in.'),
});

export type PostgresSettings = z.infer<typeof PostgresSettingsSchema>;

const StoredPostgresSettingsSchema = PostgresSettingsSchema.safeExtend({ host: StoredServerHostSchema });

export const postgresConnection = {
  type: 'postgres',
  label: 'PostgreSQL',
  settingsSchema: PostgresSettingsSchema,
  storedSettingsSchema: StoredPostgresSettingsSchema,
  secretRefs: (settings) => ({ password: settings.auth.secretRef, ...(settings.ssl.caRef && { ca: settings.ssl.caRef }) }),
  host: (settings) => settings.host,
  hostKey: 'host',
} satisfies ConnectionSpec<typeof PostgresSettingsSchema>;
