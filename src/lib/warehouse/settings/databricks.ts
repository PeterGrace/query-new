import { z } from 'zod';
import { HostBoundSecretRefSchema } from '../../org-config/secret-ref.ts';
import type { ConnectionSpec } from './spec.ts';

const nonEmpty = z.string().trim().min(1);

// A DNS name: dot-separated labels of letters, digits and inner hyphens.
const HOST_NAME = /^(?=.{1,253}$)[a-z0-9](?:[a-z0-9-]{0,61}[a-z0-9])?(?:\.[a-z0-9](?:[a-z0-9-]{0,61}[a-z0-9])?)+$/i;

const WAREHOUSE_PATH = /^\/sql\/1\.0\/(?:warehouses|endpoints)\/([0-9a-f]+)\/?$/;

/** The SQL warehouse id in an HTTP path, or why there is none. */
export function warehouseIdFromHttpPath(httpPath: string): { id: string } | { error: string } {
  const path = httpPath.trim();
  const id = WAREHOUSE_PATH.exec(path)?.[1];
  if (id) return { id };
  if (/^\/sql\/protocolv1\//.test(path)) {
    return { error: 'This HTTP path is for an all-purpose cluster; query.new needs a SQL warehouse (HTTP path /sql/1.0/warehouses/<id>).' };
  }
  return { error: 'Must be a SQL warehouse HTTP path like /sql/1.0/warehouses/1234567890abcdef (Connection details tab of the warehouse).' };
}

// Both secrets go to https://<host>, which is chosen here: "secret:" refs only, as for postgres.ts.
const PatAuthSchema = z.strictObject({
  mode: z.literal('pat').describe('Sign in with a personal access token.'),
  secretRef: HostBoundSecretRefSchema.describe('Secret reference holding the personal access token: "secret:NAME".'),
});

const OAuthM2MAuthSchema = z.strictObject({
  mode: z.literal('oauth-m2m').describe('Sign in as a service principal with OAuth machine-to-machine credentials (recommended).'),
  clientId: nonEmpty.describe("The service principal's OAuth client id (its application id)."),
  secretRef: HostBoundSecretRefSchema.describe('Secret reference holding the OAuth secret created for the service principal: "secret:NAME".'),
});

export const DatabricksSettingsSchema = z.strictObject({
  host: nonEmpty
    .refine((host) => HOST_NAME.test(host), {
      error: 'Must be the workspace host name only, without https:// or a path, e.g. dbc-1234abcd-5678.cloud.databricks.com',
    })
    .describe('Workspace host name, without https:// or a path, e.g. dbc-1234abcd-5678.cloud.databricks.com or adb-123456789.12.azuredatabricks.net.'),
  httpPath: nonEmpty
    .superRefine((path, ctx) => {
      const parsed = warehouseIdFromHttpPath(path);
      if ('error' in parsed) ctx.addIssue({ code: 'custom', message: parsed.error });
    })
    .describe("The SQL warehouse's HTTP path, e.g. /sql/1.0/warehouses/1234567890abcdef (Connection details tab of the warehouse)."),
  catalog: nonEmpty.describe('Unity Catalog catalog the agent answers from, e.g. main.'),
  schemas: z
    .array(nonEmpty)
    .min(1)
    .describe('Schemas in the catalog the agent may answer from; listing and describing tables stay inside them. Unity Catalog stores names in lower case.'),
  auth: z.discriminatedUnion('mode', [PatAuthSchema, OAuthM2MAuthSchema]).describe('How to sign in.'),
});

export type DatabricksSettings = z.infer<typeof DatabricksSettingsSchema>;

export const databricksConnection = {
  type: 'databricks',
  label: 'Databricks SQL',
  settingsSchema: DatabricksSettingsSchema,
  secretRefs: (settings): Record<string, string> => (settings.auth.mode === 'pat' ? { token: settings.auth.secretRef } : { clientSecret: settings.auth.secretRef }),
  host: (settings) => settings.host,
  hostKey: 'host',
} satisfies ConnectionSpec<typeof DatabricksSettingsSchema>;
