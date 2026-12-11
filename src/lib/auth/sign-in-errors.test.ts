import { describe, expect, it } from 'vitest';
import { CREDENTIALS_SIGN_IN_FAILED, EMAIL_LINK_RATE_LIMITED_MESSAGE, SIGN_IN_FAILED, signInErrorMessage } from './sign-in-errors';
import { EMAIL_LINK_RATE_LIMITED } from './email-link-constants';

describe('signInErrorMessage', () => {
  it('explains a rejected account', () => {
    expect(signInErrorMessage('AccessDenied')).toBe('This account is not allowed to sign in.');
  });

  it('keeps the credentials message', () => {
    expect(signInErrorMessage('CredentialsSignin')).toBe(CREDENTIALS_SIGN_IN_FAILED);
  });

  it('explains an unusable sign-in link and a refused link request', () => {
    expect(signInErrorMessage('Verification')).toBe('This sign-in link has expired or was already used. Request a new one.');
    expect(signInErrorMessage(EMAIL_LINK_RATE_LIMITED)).toBe(EMAIL_LINK_RATE_LIMITED_MESSAGE);
  });

  it('falls back to a generic message instead of the raw code', () => {
    expect(signInErrorMessage('Configuration')).toBe(SIGN_IN_FAILED);
    expect(signInErrorMessage('SomethingNew')).toBe(SIGN_IN_FAILED);
    expect(signInErrorMessage('toString')).toBe(SIGN_IN_FAILED);
  });
});
