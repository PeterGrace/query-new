import { EMAIL_LINK_RATE_LIMITED } from './email-link-constants';

export const SIGN_IN_FAILED = 'Sign in failed. Please try again.';
export const CREDENTIALS_SIGN_IN_FAILED = 'Sign in failed. Please check your email and try again.';
export const EMAIL_LINK_RATE_LIMITED_MESSAGE = 'Too many sign-in links requested. Wait a few minutes and try again.';

/** `?error=` codes of sign-up (src/lib/auth/session-access.ts allowSignUp). */
export const SIGN_UP_UNVERIFIED = 'SignUpUnverified';
export const SIGN_UP_RATE_LIMITED = 'SignUpRateLimited';
export const SIGN_UP_CLOSED = 'SignUpClosed';
export const SIGN_UP_DISPOSABLE_EMAIL = 'DisposableEmail';

const MESSAGES: Record<string, string> = {
  AccessDenied: 'This account is not allowed to sign in.',
  CredentialsSignin: CREDENTIALS_SIGN_IN_FAILED,
  // Auth.js's code for a sign-in link that is unknown, already used or expired.
  Verification: 'This sign-in link has expired or was already used. Request a new one.',
  [EMAIL_LINK_RATE_LIMITED]: EMAIL_LINK_RATE_LIMITED_MESSAGE,
  [SIGN_UP_UNVERIFIED]: "Your sign-in provider didn't confirm that this email address is yours, so it can't be used to create an account. Try another sign-in method.",
  [SIGN_UP_RATE_LIMITED]: 'Too many accounts created from here. Wait a while and try again.',
  [SIGN_UP_CLOSED]: 'There is no account for this email. Ask an organization admin to invite you.',
  [SIGN_UP_DISPOSABLE_EMAIL]: "Accounts can't be created with a disposable email address. Use your work or personal email instead.",
};

/**
 * Text for an Auth.js `?error=` code on /login (pages.error). Unknown codes,
 * Configuration included, get the generic message rather than the raw code.
 */
export function signInErrorMessage(code: string): string {
  return Object.hasOwn(MESSAGES, code) ? MESSAGES[code] : SIGN_IN_FAILED;
}
