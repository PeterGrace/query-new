import { afterEach, describe, expect, it, vi } from 'vitest';
import { secureCookie } from './secure-cookie';

afterEach(() => vi.unstubAllEnvs());

describe('secureCookie', () => {
  it.each([
    ['https://q.example', undefined, undefined, {}, true],
    ['http://localhost:3000', undefined, undefined, {}, false],
    ['http://pod.internal', 'https://q.example', undefined, {}, true],
    ['https://pod.internal', 'http://localhost:3000', undefined, {}, true],
    ['http://pod.internal', 'http://localhost:3000', undefined, { 'x-forwarded-proto': 'https' }, true],
    ['http://pod.internal', undefined, 'https://q.example', {}, true],
    ['http://pod.internal', 'https://q.example', 'http://localhost', {}, true],
    ['http://pod.internal', undefined, undefined, { 'x-forwarded-proto': 'https, http' }, true],
    ['http://pod.internal', undefined, undefined, { 'x-forwarded-proto': 'invalid' }, true],
    ['http://pod.internal', 'not a URL', undefined, {}, true],
    ['http://pod.internal', '', undefined, {}, false],
  ] as const)('uses scheme for %s (AUTH_URL=%s, NEXTAUTH_URL=%s)', (url, authUrl, legacyUrl, headers, expected) => {
    vi.stubEnv('AUTH_URL', authUrl);
    vi.stubEnv('NEXTAUTH_URL', legacyUrl);
    expect(secureCookie(new Request(url, { headers }))).toBe(expected);
  });
});
