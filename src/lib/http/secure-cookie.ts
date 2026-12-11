import { requestOrigin } from './same-origin';

/** AUTH_URL pins the public scheme behind a proxy; otherwise its forwarded scheme must be overwritten by trusted ingress. */
export function secureCookie(request: Request): boolean {
  const configured = process.env.AUTH_URL ?? process.env.NEXTAUTH_URL;
  // Unknown or malformed schemes never downgrade a privileged cookie.
  const requestScheme = requestOrigin(request);
  try {
    // A stale HTTP auth URL must not downgrade a request served over HTTPS.
    if (configured && new URL(configured).protocol !== 'http:') return true;
    return new URL(requestScheme ?? '').protocol !== 'http:';
  } catch {
    return true;
  }
}
