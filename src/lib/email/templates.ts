// Transactional email templates: plain functions of the org's branding, so
// every email names the product the org configured. A new template is a
// function returning renderEmail(...) for its own wording.

export interface EmailBrand {
  productName: string;
  /** Absolute https URL (branding.logoUrl), or null for a text-only header. */
  logoUrl: string | null;
}

export interface EmailContent {
  subject: string;
  text: string;
  html: string;
}

export type EmailTemplate = (brand: EmailBrand) => EmailContent;

const HTML_ESCAPES: Record<string, string> = { '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' };

export function escapeHtml(value: string): string {
  return value.replace(/[&<>"']/g, (c) => HTML_ESCAPES[c]);
}

interface EmailBody {
  subject: string;
  heading: string;
  /** Plain text; escaped for the HTML part. */
  paragraphs: string[];
  /** A button in HTML, the bare URL in text. Left out unless the URL is safe to link (actionUrlAllowed). */
  action?: { label: string; url: string };
}

/**
 * Whether an action URL may go in an email: an absolute http(s) URL. Anything
 * else (javascript:, data:, relative, malformed) gets no button. http stays
 * allowed: a deployment served over http sends http sign-in links.
 */
export function actionUrlAllowed(url: string): boolean {
  if (!URL.canParse(url)) return false;
  const { protocol } = new URL(url);
  return protocol === 'https:' || protocol === 'http:';
}

/** The branded layout every template shares: header with logo or product name, heading, paragraphs, optional button. */
export function renderEmail(brand: EmailBrand, body: EmailBody): EmailContent {
  const product = escapeHtml(brand.productName);
  const header = brand.logoUrl
    ? `<img src="${escapeHtml(brand.logoUrl)}" alt="${product}" height="32" style="height:32px;border:0">`
    : `<strong style="font-size:18px">${product}</strong>`;
  const paragraphs = body.paragraphs.map((p) => `<p style="margin:0 0 16px">${escapeHtml(p)}</p>`).join('');
  const safeAction = body.action && actionUrlAllowed(body.action.url) ? body.action : undefined;
  const action = safeAction
    ? `<p style="margin:24px 0"><a href="${escapeHtml(safeAction.url)}" style="background:#111;color:#fff;padding:10px 16px;border-radius:6px;text-decoration:none">${escapeHtml(safeAction.label)}</a></p>`
    : '';
  const html =
    `<!doctype html><html><body style="margin:0;padding:24px;font-family:-apple-system,Segoe UI,Helvetica,Arial,sans-serif;color:#111;line-height:1.5">` +
    `<div style="max-width:560px;margin:0 auto"><div style="margin-bottom:24px">${header}</div>` +
    `<h1 style="font-size:20px;margin:0 0 16px">${escapeHtml(body.heading)}</h1>${paragraphs}${action}` +
    `<p style="margin:32px 0 0;font-size:12px;color:#666">Sent by ${product}.</p></div></body></html>`;
  const text = [
    body.heading,
    '',
    ...body.paragraphs.flatMap((p) => [p, '']),
    ...(safeAction ? [`${safeAction.label}: ${safeAction.url}`, ''] : []),
    `Sent by ${brand.productName}.`,
  ].join('\n');
  return { subject: body.subject, text, html };
}

/** Email-link sign-in (src/lib/auth/email-link.ts). `url` signs in whoever opens it, once. */
export function signInLinkEmail({ url, expiresInMinutes }: { url: string; expiresInMinutes: number }): EmailTemplate {
  return (brand) =>
    renderEmail(brand, {
      subject: `Sign in to ${brand.productName}`,
      heading: `Sign in to ${brand.productName}`,
      paragraphs: [
        `Use the link below to sign in. It works once and expires in ${expiresInMinutes} minutes.`,
        `If you didn't ask to sign in, ignore this email: nobody can sign in without the link.`,
      ],
      action: { label: 'Sign in', url },
    });
}

/** A first-run install's setup link (src/lib/auth/setup.ts). `url` makes whoever opens it owner, once. */
export function setupLinkEmail({ url, expiresInHours }: { url: string; expiresInHours: number }): EmailTemplate {
  return (brand) =>
    renderEmail(brand, {
      subject: `Set up ${brand.productName}`,
      heading: `Set up ${brand.productName}`,
      paragraphs: [
        `This new install names you as its first owner. Use the link below to sign in and set it up. It works once and expires in ${expiresInHours} hours.`,
        `If you didn't expect this, ignore this email and tell whoever runs the install.`,
      ],
      action: { label: 'Set up', url },
    });
}

/** A notification, for people who turned on email in the notifications panel (src/lib/notifications/email.ts). */
export function notificationEmail({ title, body, url }: { title: string; body: string; url: string | null }): EmailTemplate {
  return (brand) =>
    renderEmail(brand, {
      // Titles can carry user text (a scheduled query's name): one line, as a header must be.
      subject: title.replace(/[\r\n]+/g, ' '),
      heading: title,
      paragraphs: [body, `You get these because email notifications are on. Turn them off in ${brand.productName}'s notification settings.`],
      action: url ? { label: 'Open', url } : undefined,
    });
}

/** The admin check from Settings: proves the sender works end to end. */
export function testEmail({ requestedBy }: { requestedBy: string }): EmailTemplate {
  return (brand) =>
    renderEmail(brand, {
      subject: `${brand.productName} test email`,
      heading: 'Email is working',
      paragraphs: [
        `This is a test email from ${brand.productName}, sent by ${requestedBy} from Settings.`,
        `If you received it, email from ${brand.productName} reaches this inbox.`,
      ],
    });
}
