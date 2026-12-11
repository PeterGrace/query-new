import { readFileSync } from 'node:fs';
import { describe, expect, it, vi } from 'vitest';
import { assertAuthSecret, PLACEHOLDER_AUTH_SECRETS } from './secret';

const STRONG = 'kQ3x9vL2mT8rB5nW1yH7cJ4fD6gS0aZe';

function check(env: Record<string, string | undefined>) {
  const warn = vi.fn();
  assertAuthSecret(env, warn);
  return warn;
}

describe('assertAuthSecret', () => {
  it('fails in production on every placeholder from the example files, trimmed', () => {
    for (const placeholder of PLACEHOLDER_AUTH_SECRETS) {
      expect(() => check({ NODE_ENV: 'production', AUTH_SECRET: placeholder })).toThrow(/^AUTH_SECRET is a placeholder from the example files/);
      expect(() => check({ NODE_ENV: 'production', AUTH_SECRET: ` ${placeholder} ` })).toThrow('openssl rand -base64 32');
    }
  });

  it('refuses the value .env.local.example ships', () => {
    const shipped = /^AUTH_SECRET=(.*)$/m.exec(readFileSync('.env.local.example', 'utf8'))?.[1];
    expect(shipped).toBeTruthy();
    expect(() => check({ NODE_ENV: 'production', AUTH_SECRET: shipped })).toThrow('AUTH_SECRET is a placeholder');
  });

  it('only warns in production on a secret under 32 characters', () => {
    const warn = check({ NODE_ENV: 'production', AUTH_SECRET: 'short-but-real' });
    expect(warn).toHaveBeenCalledWith(expect.stringMatching(/^\[auth\] AUTH_SECRET is shorter than 32 characters/));
  });

  it('passes a strong secret, and leaves an unset one to Auth.js', () => {
    expect(check({ NODE_ENV: 'production', AUTH_SECRET: STRONG })).not.toHaveBeenCalled();
    expect(check({ NODE_ENV: 'production' })).not.toHaveBeenCalled();
    expect(check({ NODE_ENV: 'production', AUTH_SECRET: ' ' })).not.toHaveBeenCalled();
  });

  it('accepts anything outside production, so a copied .env.local.example works in dev', () => {
    for (const NODE_ENV of ['development', 'test', undefined]) {
      expect(check({ NODE_ENV, AUTH_SECRET: PLACEHOLDER_AUTH_SECRETS[0] })).not.toHaveBeenCalled();
      expect(check({ NODE_ENV, AUTH_SECRET: 'short' })).not.toHaveBeenCalled();
    }
  });
});
