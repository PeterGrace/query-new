import { describe, expect, it } from 'vitest';
import { hasSessionCookie } from './session-cookie';

const jar = (values: Record<string, string>) => ({
  get: (name: string) => (name in values ? { value: values[name] } : undefined),
});

describe('hasSessionCookie', () => {
  it('accepts the http and the https cookie', () => {
    expect(hasSessionCookie(jar({ 'authjs.session-token': 't' }))).toBe(true);
    expect(hasSessionCookie(jar({ '__Secure-authjs.session-token': 't' }))).toBe(true);
  });

  it('rejects a missing or empty cookie', () => {
    expect(hasSessionCookie(jar({}))).toBe(false);
    expect(hasSessionCookie(jar({ 'authjs.session-token': '' }))).toBe(false);
  });
});
