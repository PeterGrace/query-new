import { z } from 'zod';
import { HostBoundSecretRefSchema, SecretRefSchema } from '../../org-config/secret-ref.ts';
import { HOST_NAME } from './host.ts';
import type { ConnectionSpec } from './spec.ts';

const nonEmpty = z.string().trim().min(1);

export const RedshiftSettingsSchema = z.strictObject({
  host: nonEmpty
    .regex(HOST_NAME, { error: 'A host name only, without port, database or scheme' })
    .describe(
      'Endpoint host name: a provisioned cluster (<cluster>.<id>.<region>.redshift.amazonaws.com) or a Serverless workgroup (<workgroup>.<account>.<region>.redshift-serverless.amazonaws.com).',
    ),
  port: z.number().int().min(1).max(65535).default(5439).describe('TCP port. Default 5439.'),
  database: nonEmpty.default('dev').describe('Database to connect to. Default "dev".'),
  user: nonEmpty.describe('Database user to sign in as: a read-only user (see the setup guide).'),
  schemas: z
    .array(nonEmpty)
    .min(1)
    .describe('Schemas the agent may answer from, external (Spectrum) schemas included; listing and describing tables stay inside them. Exact names: Redshift folds unquoted names to lower case.'),
  ssl: z
    .strictObject({
      mode: z
        .enum(['require', 'verify-full'])
        .default('verify-full')
        .describe('"require": encrypted, but the certificate is not checked. "verify-full" (default): encrypted, with the certificate checked against the CA and the host name. Redshift always accepts TLS, so there is no "disable".'),
      caRef: SecretRefSchema.optional().describe('Secret reference holding a CA certificate (PEM) to verify the server with. Only with verify-full; without it the system CAs apply, which cover Redshift\'s Amazon-issued certificates.'),
    })
    .refine((ssl) => !ssl.caRef || ssl.mode === 'verify-full', { error: 'caRef is only used with mode "verify-full"' })
    .default({ mode: 'verify-full' })
    .describe('TLS to the cluster or workgroup.'),
  auth: z
    .strictObject({
      mode: z.literal('password').describe('Sign in with the database user\'s password. (IAM and the Data API come later.)'),
      // As for llm.baseUrl (org-config/schema.ts): the host is chosen here, and a server can ask for the password in clear text.
      secretRef: HostBoundSecretRefSchema.describe('Secret reference holding the password: "secret:NAME".'),
    })
    .describe('How to sign in.'),
});

export type RedshiftSettings = z.infer<typeof RedshiftSettingsSchema>;

export const redshiftConnection = {
  type: 'redshift',
  label: 'Amazon Redshift',
  settingsSchema: RedshiftSettingsSchema,
  secretRefs: (settings) => ({ password: settings.auth.secretRef, ...(settings.ssl.caRef && { ca: settings.ssl.caRef }) }),
  host: (settings) => settings.host,
  hostKey: 'host',
} satisfies ConnectionSpec<typeof RedshiftSettingsSchema>;
