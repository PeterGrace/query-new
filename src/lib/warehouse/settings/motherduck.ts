import { z } from 'zod';
import { SecretRefSchema } from '../../org-config/secret-ref.ts';
import type { ConnectionSpec } from './spec.ts';

const nonEmpty = z.string().trim().min(1);

const DEFAULT_HOST = 'pg.us-east-1-aws.motherduck.com';
const MD_HOST = /^pg\.[a-z0-9-]+-(aws|azure)\.motherduck\.com$/;
// A database name, not `md:` (which attaches every database): attach_mode=single then scopes the catalog to it.
// A leading digit is allowed: MotherDuck accepts CREATE DATABASE "123db".
const DATABASE_NAME = /^[A-Za-z0-9_][A-Za-z0-9_-]*$/;


export const MotherDuckSettingsSchema = z.strictObject({
  host: z
    .string()
    .trim()
    .regex(MD_HOST, { error: 'Must be MotherDuck\'s Postgres endpoint for your region, e.g. "pg.us-east-1-aws.motherduck.com" or "pg.<region>-azure.motherduck.com"' })
    .default(DEFAULT_HOST)
    .describe('MotherDuck\'s Postgres endpoint for your organization\'s region: pg.<region>-aws.motherduck.com or pg.<region>-azure.motherduck.com. Default pg.us-east-1-aws.motherduck.com. Find the region with SELECT * FROM md_user_info() in the MotherDuck UI.'),
  database: z
    .string()
    .trim()
    .regex(DATABASE_NAME, { error: 'Must be one database name, e.g. "analytics" (letters, digits, _ and -, not starting with -; not "md:")' })
    .describe('The MotherDuck database to answer from, e.g. analytics. Only this database is attached, so the agent sees one catalog.'),
  schemas: z
    .array(nonEmpty)
    .min(1)
    .default(['main'])
    .describe('Schemas in the database the agent may answer from; listing and describing tables stay inside them. Default ["main"]. Exact names, as duckdb_schemas() lists them.'),
  auth: z
    .strictObject({
      mode: z.literal('token').describe('Sign in with a MotherDuck access token.'),
      tokenKind: z
        .enum(['read-scaling', 'read-write'])
        .default('read-scaling')
        .describe('The kind of token in the secret. "read-scaling" (default, recommended): connects to read-only replicas, which can lag the database by minutes. "read-write": can change data, so query.new\'s read-only guard is the only write barrier; the connection test reports read-only as unknown.'),
      // env: allowed, as for Snowflake: `host` can only be one of MotherDuck's own endpoints (MD_HOST), the token's issuer.
      secretRef: SecretRefSchema.describe('Secret reference holding the MotherDuck access token: "env:NAME" or "secret:NAME".'),
    })
    .describe('How to sign in.'),
});

export type MotherDuckSettings = z.infer<typeof MotherDuckSettingsSchema>;

export const motherDuckConnection = {
  type: 'motherduck',
  label: 'MotherDuck',
  settingsSchema: MotherDuckSettingsSchema,
  secretRefs: (settings) => ({ token: settings.auth.secretRef }),
  host: (settings) => settings.host,
  hostKey: 'host',
} satisfies ConnectionSpec<typeof MotherDuckSettingsSchema>;
