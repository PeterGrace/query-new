import { afterEach, describe, expect, it, vi } from 'vitest';
import { escapeHtml, notificationEmail, renderEmail, signInLinkEmail, testEmail } from './templates';

afterEach(() => {
  vi.unstubAllEnvs();
});

describe('renderEmail', () => {
  const brand = { productName: 'Acme <Insights>', logoUrl: 'https://cdn.acme.com/logo.png?a=1&b="2"' };

  it('escapes every interpolated value in the HTML part', () => {
    const { html } = renderEmail(brand, {
      subject: 's',
      heading: '<script>alert(1)</script>',
      paragraphs: ['Tom & "Jerry"'],
      action: { label: 'Go <now>', url: 'https://acme.com/?x="y"&z' },
    });
    expect(html).not.toContain('<script>');
    expect(html).toContain('&lt;script&gt;');
    expect(html).toContain('Tom &amp; &quot;Jerry&quot;');
    expect(html).toContain('alt="Acme &lt;Insights&gt;"');
    expect(html).toContain('src="https://cdn.acme.com/logo.png?a=1&amp;b=&quot;2&quot;"');
    expect(html).toContain('href="https://acme.com/?x=&quot;y&quot;&amp;z"');
  });

  it('keeps the text part unescaped and puts the action URL in it', () => {
    const { text } = renderEmail(brand, { subject: 's', heading: 'Hi', paragraphs: ['a & b'], action: { label: 'Open', url: 'https://acme.com' } });
    expect(text).toBe('Hi\n\na & b\n\nOpen: https://acme.com\n\nSent by Acme <Insights>.');
  });

  it('shows the product name instead of a logo when none is configured', () => {
    const { html } = renderEmail({ productName: 'query.new', logoUrl: null }, { subject: 's', heading: 'h', paragraphs: [] });
    expect(html).not.toContain('<img');
    expect(html).toContain('<strong style="font-size:18px">query.new</strong>');
  });
});

describe('renderEmail action', () => {
  const brand = { productName: 'Acme', logoUrl: null };
  const withAction = (url: string) => renderEmail(brand, { subject: 's', heading: 'h', paragraphs: [], action: { label: 'Open', url } });

  it.each(['javascript:alert(1)', 'data:text/html,<b>x</b>', '/relative/path', 'not a url'])('renders no button for %s', (url) => {
    const { html, text } = withAction(url);
    expect(html).not.toContain('<a ');
    expect(text).not.toContain('Open:');
  });

  it('renders the button for an absolute http URL, as an http deployment sends', () => {
    expect(withAction('http://query.acme.internal/api/auth/callback/email-link?token=t').html).toContain('href="http://query.acme.internal/api/auth/callback/email-link?token=t"');
  });
});

describe('signInLinkEmail', () => {
  it('is branded, carries the link as its action and says how long it works', () => {
    const url = 'https://acme.example/api/auth/callback/email-link?token=t&email=bob%40acme.com';
    const content = signInLinkEmail({ url, expiresInMinutes: 15 })({ productName: 'Acme Insights', logoUrl: null });
    expect(content.subject).toBe('Sign in to Acme Insights');
    expect(content.text).toContain(`Sign in: ${url}`);
    expect(content.text).toContain('It works once and expires in 15 minutes.');
    expect(content.html).toContain(`href="${url.replace('&', '&amp;')}"`);
  });
});

describe('testEmail', () => {
  it('is branded with the product name and names who sent it', () => {
    const content = testEmail({ requestedBy: 'admin@acme.com' })({ productName: 'Acme Insights', logoUrl: null });
    expect(content.subject).toBe('Acme Insights test email');
    expect(content.text).toContain('sent by admin@acme.com from Settings');
    expect(content.html).toContain('Acme Insights');
  });
});

describe('notificationEmail', () => {
  it('keeps a title with line breaks on one subject line', () => {
    const email = notificationEmail({ title: 'Threshold Alert: ARR\r\nBcc: x@evil.com', body: 'b', url: null })({ productName: 'Acme', logoUrl: null });
    expect(email.subject).toBe('Threshold Alert: ARR Bcc: x@evil.com');
  });
});

describe('escapeHtml', () => {
  it('escapes the five HTML-significant characters', () => {
    expect(escapeHtml(`&<>"'`)).toBe('&amp;&lt;&gt;&quot;&#39;');
  });
});
