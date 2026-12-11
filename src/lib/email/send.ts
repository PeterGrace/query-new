import { getBranding } from '@/lib/org-config/get-branding';
import { hostPolicyForOrg } from '@/lib/orgs/platform';
import { EmailNotConfiguredError, getEmailSettings, type EmailSettings } from './settings';
import type { EmailTemplate } from './templates';
import { sendWithResend, sendWithSmtp, type OutgoingEmail } from './transports';

/** The provider refused or couldn't be reached. The message names no credential. */
export class EmailSendError extends Error {
  constructor(message: string) {
    super(message);
    this.name = 'EmailSendError';
  }
}

/** A password as percent-decoded, or as is when it isn't valid percent-encoding. */
function decoded(password: string): string {
  try {
    return decodeURIComponent(password);
  } catch {
    return password;
  }
}

function credentials(settings: EmailSettings): string[] {
  if (settings.provider === 'resend') return [settings.apiKey];
  const { smtp } = settings;
  if ('url' in smtp) {
    // The URL itself and the password inside it, raw and decoded.
    const password = URL.canParse(smtp.url) ? new URL(smtp.url).password : '';
    return [smtp.url, password, decoded(password)];
  }
  return smtp.auth ? [smtp.auth.pass] : [];
}

/** Errors may quote what the server was sent; never let a credential through to a log or a response. */
function redact(message: string, secrets: string[]): string {
  return secrets.filter((s) => s.length > 0).reduce((m, s) => m.split(s).join('[redacted]'), message);
}

/**
 * What a send failure logs: the transport's codes, never its message, which
 * often quotes the recipient ("550 <jane@acme.com>: no such user"). Nodemailer
 * sets code and responseCode, Resend failures carry the HTTP status, and a
 * failed fetch has its code on the cause.
 */
export function sendErrorCode(err: unknown): string {
  if (!(err instanceof Error)) return 'unknown error';
  const { code, responseCode, status } = err as Error & { code?: unknown; responseCode?: unknown; status?: unknown };
  const causeCode = (err.cause as { code?: unknown } | undefined)?.code;
  const parts: string[] = [];
  if (typeof code === 'string') parts.push(code);
  else if (typeof causeCode === 'string') parts.push(causeCode);
  if (typeof responseCode === 'number') parts.push(String(responseCode));
  if (typeof status === 'number') parts.push(`HTTP ${status}`);
  return parts.length > 0 ? parts.join(' ') : err.name;
}

/**
 * The logo for an email header: only an absolute https URL. An uploaded logo
 * resolves to the app-relative /brand-icon path, which mail clients can't load,
 * so those emails use the product-name header instead.
 */
export function emailLogoUrl(logoUrl: string | null): string | null {
  if (!logoUrl || !URL.canParse(logoUrl)) return null;
  return new URL(logoUrl).protocol === 'https:' ? logoUrl : null;
}

/**
 * Server-only: sends `template`, branded for `orgId`, to `to`, through that
 * org config's sender or else the deployment's. Returns the provider's
 * message id. Throws EmailNotConfiguredError with no sender (callers that can
 * do without email check getEmailStatus() first and hide themselves), and
 * logs then throws any other failure: nothing is dropped silently.
 */
export async function sendEmail(orgId: string, to: string, template: EmailTemplate): Promise<{ id: string | null }> {
  let settings: EmailSettings;
  try {
    settings = await getEmailSettings(orgId);
  } catch (err) {
    if (!(err instanceof EmailNotConfiguredError)) console.error('[email] not sent: the sender could not be loaded:', err);
    throw err;
  }

  const brand = await getBranding(orgId);
  const content = template({ productName: brand.productName, logoUrl: emailLogoUrl(brand.logoUrl) });
  const email: OutgoingEmail = {
    from: { name: brand.productName, address: settings.from },
    replyTo: settings.replyTo,
    to,
    ...content,
  };

  try {
    const id = settings.provider === 'resend'
      ? await sendWithResend(settings.apiKey, email)
      : await sendWithSmtp(settings.smtp, email, settings.source === 'org-config' ? { policy: hostPolicyForOrg(orgId) } : undefined);
    return { id };
  } catch (err) {
    const message = redact(err instanceof Error ? err.message : String(err), credentials(settings));
    console.error(`[email] ${settings.provider} (${settings.source}) failed to send "${content.subject}": ${sendErrorCode(err)}`);
    throw new EmailSendError(`Sending through ${settings.provider} failed: ${message}`);
  }
}
