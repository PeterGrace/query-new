/**
 * An email address as a server log may show it: the first character and the
 * domain, "j***@acme.com". The domain is what tells a wrong workspace or a
 * typo apart; the rest says who. Log a profile id instead where there is one.
 */
export function redactEmail(email: string | null | undefined): string {
  if (!email) return '(no email)';
  const at = email.lastIndexOf('@');
  if (at <= 0) return '[redacted]';
  return `${email[0]}***@${email.slice(at + 1).toLowerCase()}`;
}
