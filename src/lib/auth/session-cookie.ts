// Auth.js's session cookie: the plain name over http, the __Secure- one over
// https. Its presence is the cheap "signed in" signal for code that runs before
// (or instead of) a full auth() check: the proxy's redirect and the root
// layout's choice to render the history panel. Pages still call auth().

const SESSION_COOKIE_NAMES = ['authjs.session-token', '__Secure-authjs.session-token'] as const;

export function hasSessionCookie(cookies: { get(name: string): { value: string } | undefined }): boolean {
  return SESSION_COOKIE_NAMES.some((name) => !!cookies.get(name)?.value);
}
