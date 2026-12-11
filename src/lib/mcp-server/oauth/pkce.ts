import { createHash, timingSafeEqual } from 'node:crypto';

/**
 * PKCE (RFC 7636), S256 only: OAuth 2.1 and the MCP spec require it of every
 * client, and `plain` would hand a code interceptor the verifier.
 */

/** base64url(SHA-256(verifier)) is always 43 characters. */
export function isValidCodeChallenge(challenge: string | null | undefined): challenge is string {
  return typeof challenge === 'string' && /^[A-Za-z0-9_-]{43}$/.test(challenge);
}

/** RFC 7636 §4.1: 43 to 128 unreserved characters. */
export function isValidCodeVerifier(verifier: string | null | undefined): verifier is string {
  return typeof verifier === 'string' && /^[A-Za-z0-9\-._~]{43,128}$/.test(verifier);
}

export function s256(verifier: string): string {
  return createHash('sha256').update(verifier, 'ascii').digest('base64url');
}

export function verifyPkce(verifier: string | null | undefined, challenge: string): boolean {
  if (!isValidCodeVerifier(verifier)) return false;
  const expected = Buffer.from(challenge, 'utf8');
  const given = Buffer.from(s256(verifier), 'utf8');
  return given.length === expected.length && timingSafeEqual(given, expected);
}
