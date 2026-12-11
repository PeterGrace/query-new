import { z } from 'zod';
import { isReservedOrgSecretName, SECRET_REF_NAME_SOURCE } from './secret-names.ts';

// Secret references in org config, on their own so modules org-config/schema.ts
// imports (connection settings, src/lib/warehouse/settings/) can use them
// without a cycle. Same import rules as schema.ts: zod and .ts siblings only.

/**
 * A pointer to a secret, never the secret itself: "env:NAME" reads an
 * environment variable, "secret:NAME" names a key in the org secrets store.
 */
export const SECRET_REF_PATTERN = new RegExp(`^(env|secret):${SECRET_REF_NAME_SOURCE}$`);

/**
 * Deploy-level secrets an "env:NAME" ref may never name. An admin-imported
 * config can point a ref at any env var and also choose where it is sent
 * (llm.baseUrl, integration URLs), so without this it could exfiltrate the
 * database credentials or the keys that sign sessions and encrypt the org
 * secrets store. Integration tokens (SNOWFLAKE_TOKEN, LINEAR_API_KEY, ...)
 * stay allowed: referencing them is what env: refs are for.
 */
export const DENIED_ENV_SECRET_REFS = {
  names: [
    // Org secrets store key (secret-crypto.ts), and the unwrap-only master
    // key used while rotating it (master-key.ts).
    'ENCRYPTION_SECRET',
    'ENCRYPTION_SECRET_SECONDARY',
    // Unused today; reserved as the obvious name for a future app-wide key.
    'APP_ENCRYPTION_KEY',
    // Auth.js session signing; also keys impersonation tokens.
    'AUTH_SECRET',
    'NEXTAUTH_SECRET',
    // Magic-link email sender.
    'AUTH_RESEND_KEY',
    // The deployment's SMTP sender (src/lib/email/settings.ts).
    'SMTP_PASSWORD',
    'SMTP_URL',
    // libpq password node-postgres reads for the app database.
    'PGPASSWORD',
    // Login OAuth client secrets (AUTH_GOOGLE_SECRET, AUTH_MICROSOFT_ENTRA_ID_SECRET,
    // AUTH_OIDC_SECRET; the env fallback in src/lib/auth/providers.ts) are deliberately allowed: org
    // config's auth providers reference them via clientSecretRef, and leaking one
    // doesn't forge sessions.
  ],
  // DATABASE_URL, DATABASE_PASSWORD, ... (src/lib/db/connection-config.ts).
  // AUTH_SECRET_1, _2, ...: Auth.js reads these as rotated session keys.
  prefixes: ['DATABASE_', 'AUTH_SECRET_'],
} as const;

/** Case-insensitive: env lookups are on Windows. */
export function isDeniedEnvSecretName(name: string): boolean {
  const upper = name.toUpperCase();
  return (
    (DENIED_ENV_SECRET_REFS.names as readonly string[]).includes(upper) ||
    DENIED_ENV_SECRET_REFS.prefixes.some((prefix) => upper.startsWith(prefix))
  );
}

export const SecretRefSchema = z
  .string()
  .regex(SECRET_REF_PATTERN, 'Must be a secret reference like "env:NAME" or "secret:NAME", never an inline secret')
  .refine((ref) => !(ref.startsWith('env:') && isDeniedEnvSecretName(ref.slice(4))), {
    error: (issue) => `"${String(issue.input)}" names a deploy-level secret that org config may not reference`,
  })
  .refine((ref) => !(ref.startsWith('secret:') && isReservedOrgSecretName(ref.slice(7))), {
    error: (issue) => `"${String(issue.input)}" names a secret the app manages for a connection, which org config may not reference`,
  })
  .describe('Secret reference: "env:NAME" or "secret:NAME".');

export type SecretRef = z.infer<typeof SecretRefSchema>;

/**
 * A credential sent to a host the config chooses (a connection's host or URL):
 * "secret:NAME" only, in every org, the deployment's included, as for
 * llm.baseUrl and integration apiUrl: the deployment's env keys are never sent
 * to another host.
 */
export const HostBoundSecretRefSchema = SecretRefSchema.refine((ref) => ref.startsWith('secret:'), {
  error: 'Must be a "secret:NAME" ref: the host is set here, and the deployment\'s env keys are never sent to another host',
});
