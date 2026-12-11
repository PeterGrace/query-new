import { z } from 'zod';
import { HostBoundSecretRefSchema, SecretRefSchema } from '../../org-config/secret-ref.ts';
import { ServerHostSchema, StoredServerHostSchema } from './host.ts';
import type { ConnectionSpec } from './spec.ts';

const nonEmpty = z.string().trim().min(1);

export const MysqlSettingsSchema = z.strictObject({
  flavor: z
    .enum(['mysql', 'mariadb'])
    .default('mysql')
    .describe('"mysql" (default) for MySQL, Aurora MySQL and PlanetScale; "mariadb" for MariaDB. Picks the SQL dialect and how the time limit is set.'),
  host: ServerHostSchema.describe('Host name or IP address of the server, e.g. db.example.com: no scheme, port or path.'),
  port: z.number().int().min(1).max(65535).default(3306).describe('TCP port. Default 3306.'),
  databases: z
    .array(nonEmpty)
    .min(1)
    .describe('Databases the agent may answer from (in MySQL a database is a schema); listing and describing tables stay inside them. The first is the connection default.'),
  user: nonEmpty.describe('User to sign in as: a read-only user (see the setup guide).'),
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
      // As for postgres.ts: the host is chosen here, and a server can ask for the password in clear text.
      secretRef: HostBoundSecretRefSchema.describe('Secret reference holding the password: "secret:NAME".'),
    })
    .describe('How to sign in.'),
});

export type MysqlSettings = z.infer<typeof MysqlSettingsSchema>;
export type MysqlFlavor = MysqlSettings['flavor'];

const StoredMysqlSettingsSchema = MysqlSettingsSchema.safeExtend({ host: StoredServerHostSchema });

export const mysqlConnection = {
  type: 'mysql',
  label: 'MySQL / MariaDB',
  settingsSchema: MysqlSettingsSchema,
  storedSettingsSchema: StoredMysqlSettingsSchema,
  secretRefs: (settings) => ({ password: settings.auth.secretRef, ...(settings.ssl.caRef && { ca: settings.ssl.caRef }) }),
  host: (settings) => settings.host,
  hostKey: 'host',
} satisfies ConnectionSpec<typeof MysqlSettingsSchema>;
