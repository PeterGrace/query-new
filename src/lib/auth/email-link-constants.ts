// Shared by the server (src/lib/auth/email-link.ts) and the login form, which
// can't import that module: it reaches the database and the email sender.

/** Auth.js provider id of email-link sign-in. */
export const EMAIL_LINK_ID = 'email-link';

/** How long a sign-in link works. Auth.js's default is a day. */
export const EMAIL_LINK_MAX_AGE_MINUTES = 15;

/** Auth.js `?error=` code for a refused request (sign-in-errors.ts has its text). */
export const EMAIL_LINK_RATE_LIMITED = 'EmailLinkRateLimited';
