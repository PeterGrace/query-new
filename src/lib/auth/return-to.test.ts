import { describe, expect, it } from 'vitest';
import { signInReturnTo } from './return-to';

describe('signInReturnTo', () => {
  it('returns to the OAuth consent page, query and all', () => {
    expect(signInReturnTo('/oauth/authorize?client_id=a&state=b%20c')).toBe('/oauth/authorize?client_id=a&state=b%20c');
    expect(signInReturnTo('/oauth/authorize')).toBe('/oauth/authorize');
  });

  it.each([
    undefined,
    ['/oauth/authorize'],
    '/',
    '/settings',
    'https://evil.example/oauth/authorize',
    '//evil.example/oauth/authorize',
    '/oauth/authorize/../../settings',
    '/oauth/authorizer',
    '/oauth/authorize\\@evil.example',
    '/oauth/authorize\n',
  ])('refuses %j', (value) => {
    expect(signInReturnTo(value)).toBeNull();
  });
});
