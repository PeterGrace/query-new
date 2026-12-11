import { createServer, type Server, type Socket } from 'node:net';
import { afterEach, describe, expect, it } from 'vitest';
import { sendWithSmtp } from './transports';

/** sendWithSmtp against real nodemailer and a plain SMTP server that offers AUTH but no STARTTLS. */

let server: Server | undefined;
const sockets = new Set<Socket>();

// close() waits for open connections, so destroy them first, and await it so no handle outlives the test.
afterEach(async () => {
  for (const socket of sockets) socket.destroy();
  sockets.clear();
  const closing = server;
  server = undefined;
  if (closing) await new Promise<void>((resolve, reject) => closing.close((err) => (err ? reject(err) : resolve())));
});

/** Starts the server; returns its port and the command lines it receives. */
async function plainSmtpServer(): Promise<{ port: number; lines: string[] }> {
  const lines: string[] = [];
  server = createServer((socket) => {
    sockets.add(socket);
    socket.on('close', () => sockets.delete(socket));
    socket.write('220 plain ESMTP\r\n');
    let buffer = '';
    socket.on('data', (chunk) => {
      buffer += chunk;
      for (let i = buffer.indexOf('\r\n'); i >= 0; i = buffer.indexOf('\r\n')) {
        const line = buffer.slice(0, i);
        buffer = buffer.slice(i + 2);
        lines.push(line);
        if (/^EHLO/i.test(line)) socket.write('250-plain\r\n250 AUTH PLAIN LOGIN\r\n');
        else if (/^STARTTLS/i.test(line)) socket.write('502 not implemented\r\n');
        else if (/^AUTH/i.test(line)) socket.write('235 ok\r\n');
        else if (/^DATA/i.test(line)) socket.write('354 go\r\n');
        else if (/^QUIT/i.test(line)) socket.end('221 bye\r\n');
        else socket.write('250 ok\r\n');
      }
    });
  });
  await new Promise<void>((resolve) => server!.listen(0, '127.0.0.1', resolve));
  return { port: (server!.address() as { port: number }).port, lines };
}

const email = { from: { name: 'Acme', address: 'mail@acme.com' }, to: 'user@acme.com', subject: 'Hi', text: 'Hi', html: '<p>Hi</p>' };

describe('sendWithSmtp over a server without STARTTLS', () => {
  it('never sends the password from a connection URL in clear', async () => {
    const { port, lines } = await plainSmtpServer();
    await expect(sendWithSmtp({ url: 'smtp://u:secret@127.0.0.1:' + port }, email)).rejects.toThrow(/STARTTLS/);
    expect(lines.some((line) => /^AUTH/i.test(line))).toBe(false);
  });
});
