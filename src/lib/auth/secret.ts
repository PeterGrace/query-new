type Env = Record<string, string | undefined>;

/**
 * AUTH_SECRET values published in this repository's example files and docs
 * (.env.local.example, docs/DEVELOPMENT.md). Anyone can read them, so a
 * deployment running on one has session cookies, impersonation and support
 * tokens and MCP OAuth client ids that anyone can forge.
 */
export const PLACEHOLDER_AUTH_SECRETS: readonly string[] = [
  'dev-only-change-me-insecure-auth-secret',
  'your-auth-secret',
  '...',
];

const MIN_LENGTH = 32;

/**
 * Fails the start in production when AUTH_SECRET is one of the published
 * placeholders. A short one only warns: a deployment's existing secret may be
 * shorter, and refusing it would take that deployment down. Unset is left to
 * Auth.js, which refuses every auth request without one. Outside production
 * (npm run dev, tests) anything goes, so a copied .env.local.example works.
 */
export function assertAuthSecret(env: Env = process.env, warn: (message: string) => void = console.warn): void {
  if (env.NODE_ENV !== 'production') return;
  const secret = env.AUTH_SECRET?.trim();
  if (!secret) return;
  if (PLACEHOLDER_AUTH_SECRETS.includes(secret)) {
    throw new Error('AUTH_SECRET is a placeholder from the example files, so anyone can forge sessions with it; generate one with openssl rand -base64 32.');
  }
  if (secret.length < MIN_LENGTH) {
    warn(`[auth] AUTH_SECRET is shorter than ${MIN_LENGTH} characters; replace it with one from openssl rand -base64 32 (every session then signs out).`);
  }
}
