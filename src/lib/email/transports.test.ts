import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';

/** The two transports, with fetch and nodemailer stubbed: what each sends, and how each fails. */

const sendMail = vi.fn();
const close = vi.fn();
const createTransport = vi.fn((_options: unknown) => ({ sendMail, close }));
vi.mock('nodemailer', () => ({ createTransport: (options: unknown) => createTransport(options) }));

const { formatMailbox, sendWithResend, sendWithSmtp } = await import('./transports');

const email = {
  from: { name: 'Acme Insights', address: 'mail@acme.com' },
  replyTo: 'help@acme.com',
  to: 'user@acme.com',
  subject: 'Hello',
  text: 'Hi',
  html: '<p>Hi</p>',
};

const fetchMock = vi.fn();

beforeEach(() => {
  fetchMock.mockReset();
  vi.stubGlobal('fetch', fetchMock);
  sendMail.mockReset().mockResolvedValue({ messageId: '<m1@acme.com>' });
  close.mockClear();
  createTransport.mockClear();
});

afterEach(() => {
  vi.unstubAllGlobals();
});

describe('sendWithResend', () => {
  it('posts the message to the Resend API with the key as bearer', async () => {
    fetchMock.mockResolvedValue(new Response(JSON.stringify({ id: 'r1' }), { status: 200 }));
    expect(await sendWithResend('re_key', email)).toBe('r1');
    const [url, init] = fetchMock.mock.calls[0];
    expect(url).toBe('https://api.resend.com/emails');
    expect(init.method).toBe('POST');
    expect(init.headers).toEqual({ Authorization: 'Bearer re_key', 'Content-Type': 'application/json' });
    expect(init.signal).toBeInstanceOf(AbortSignal);
    expect(JSON.parse(init.body)).toEqual({
      from: '"Acme Insights" <mail@acme.com>',
      to: ['user@acme.com'],
      subject: 'Hello',
      text: 'Hi',
      html: '<p>Hi</p>',
      reply_to: 'help@acme.com',
    });
  });

  it('omits reply_to when unset', async () => {
    fetchMock.mockResolvedValue(new Response(JSON.stringify({ id: 'r1' }), { status: 200 }));
    await sendWithResend('re_key', { ...email, replyTo: undefined });
    expect(JSON.parse(fetchMock.mock.calls[0][1].body)).not.toHaveProperty('reply_to');
  });

  it("throws with Resend's status and message", async () => {
    fetchMock.mockResolvedValue(new Response(JSON.stringify({ statusCode: 403, message: 'The domain is not verified' }), { status: 403 }));
    await expect(sendWithResend('re_key', email)).rejects.toThrow('Resend returned 403: The domain is not verified');
    await expect(sendWithResend('re_key', email)).rejects.toMatchObject({ status: 403 });
    fetchMock.mockResolvedValue(new Response('<html>bad gateway</html>', { status: 502 }));
    await expect(sendWithResend('re_key', email)).rejects.toThrow(/^Resend returned 502$/);
  });
});

describe('sendWithSmtp', () => {
  it('sends through a transport built from host settings, then closes it', async () => {
    const auth = { user: 'mailer', pass: 'pw' };
    expect(await sendWithSmtp({ host: 'smtp.acme.com', port: 587, secure: false, auth }, email)).toBe('<m1@acme.com>');
    expect(createTransport.mock.calls[0][0]).toMatchObject({ host: 'smtp.acme.com', port: 587, secure: false, requireTLS: true, auth });
    expect(sendMail).toHaveBeenCalledWith({
      from: { name: 'Acme Insights', address: 'mail@acme.com' },
      to: 'user@acme.com',
      replyTo: 'help@acme.com',
      subject: 'Hello',
      text: 'Hi',
      html: '<p>Hi</p>',
    });
    expect(close).toHaveBeenCalled();
  });

  it('requires STARTTLS only when a password would otherwise go in clear', async () => {
    await sendWithSmtp({ host: 'relay', port: 25, secure: false }, email);
    await sendWithSmtp({ host: 'smtp', port: 465, secure: true, auth: { user: 'u', pass: 'p' } }, email);
    expect(createTransport.mock.calls.map((c) => (c[0] as { requireTLS: boolean }).requireTLS)).toEqual([false, false]);
  });

  it('passes a connection URL through', async () => {
    await sendWithSmtp({ url: 'smtps://u:p@mail.acme.com' }, email);
    expect(createTransport.mock.calls[0][0]).toMatchObject({ url: 'smtps://u:p@mail.acme.com', connectionTimeout: 15_000 });
  });

  it('requires STARTTLS for a connection URL with a password but without smtps', async () => {
    for (const url of ['smtp://u:p@mail.acme.com:587', 'smtp://relay.acme.com:25', 'smtps://u:p@mail.acme.com']) {
      await sendWithSmtp({ url }, email);
    }
    expect(createTransport.mock.calls.map((c) => (c[0] as { requireTLS: boolean }).requireTLS)).toEqual([true, false, false]);
  });

  it('closes the transport and rethrows when sending fails', async () => {
    sendMail.mockRejectedValue(new Error('Invalid login: 535 Authentication failed'));
    await expect(sendWithSmtp({ host: 'h', port: 587, secure: false }, email)).rejects.toThrow('535');
    expect(close).toHaveBeenCalled();
  });
});

describe('formatMailbox', () => {
  it('drops characters that could break out of the quoted name', () => {
    expect(formatMailbox({ name: 'A "B"\r\nBcc: x@y.com\\', address: 'a@b.com' })).toBe('"A BBcc: x@y.com" <a@b.com>');
  });
});
