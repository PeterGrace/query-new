import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import http from 'node:http';
import type { AddressInfo } from 'node:net';
import { gzipSync } from 'node:zlib';
import { isBlockedAddress, safeFetchText, type FetchPolicy } from './safe-fetch';

describe('isBlockedAddress', () => {
  it.each([
    '127.0.0.1',
    '10.1.2.3',
    '172.16.0.1',
    '192.168.1.1',
    '100.64.0.1',
    '169.254.169.254',
    '0.0.0.0',
    '224.0.0.1',
    '255.255.255.255',
    '::1',
    '::',
    'fc00::1',
    'fd12:3456::1',
    'fe80::1',
    '::ffff:127.0.0.1',
    '::ffff:a9fe:a9fe',
    '::7f00:1', // IPv4-compatible
    '64:ff9b:1::1', // local-use NAT64
    '2002:7f00:1::', // 6to4
    '2001:0::1', // Teredo
    '::ffff:0:7f00:1', // IPv4-translated
  ])('blocks %s', (ip) => {
    expect(isBlockedAddress(ip)).toBe(true);
  });

  it.each(['8.8.8.8', '151.101.1.69', '2606:4700:4700::1111'])('allows %s', (ip) => {
    expect(isBlockedAddress(ip)).toBe(false);
  });
});

// A local server stands in for the public web. The test policy lets 127.0.0.1
// and the server's port through, and blocks only the addresses a test names.
let server: http.Server;
let base: string;
const routes = new Map<string, (res: http.ServerResponse) => void>();

function testPolicy(blocked: string[] = []): FetchPolicy {
  return {
    isBlocked: (ip) => blocked.includes(ip),
    allowedPorts: new Set([Number(new URL(base).port)]),
  };
}

beforeAll(async () => {
  server = http.createServer((req, res) => {
    const handler = routes.get(req.url ?? '');
    if (handler) handler(res);
    else res.writeHead(404).end();
  });
  await new Promise<void>((resolve) => server.listen(0, '127.0.0.1', resolve));
  base = `http://127.0.0.1:${(server.address() as AddressInfo).port}`;
});

afterAll(() => new Promise<void>((resolve) => server.close(() => resolve())));

describe('safeFetchText', () => {
  it('returns the decoded body of a gzipped page', async () => {
    routes.set('/gz', (res) => {
      res.writeHead(200, { 'content-type': 'text/html', 'content-encoding': 'gzip' });
      res.end(gzipSync('<p>hello</p>'));
    });

    const page = await safeFetchText(`${base}/gz`, { policy: testPolicy() });

    expect(page).toMatchObject({ status: 200, contentType: 'text/html', body: '<p>hello</p>' });
  });

  it('follows a relative redirect', async () => {
    routes.set('/from', (res) => res.writeHead(302, { location: '/to' }).end());
    routes.set('/to', (res) => res.writeHead(200, { 'content-type': 'text/plain' }).end('landed'));

    const page = await safeFetchText(`${base}/from`, { policy: testPolicy() });

    expect(page.body).toBe('landed');
    expect(page.finalUrl).toBe(`${base}/to`);
  });

  it('refuses a redirect to a blocked address', async () => {
    routes.set('/to-metadata', (res) =>
      res.writeHead(302, { location: 'http://169.254.169.254/latest/meta-data/' }).end(),
    );

    await expect(
      safeFetchText(`${base}/to-metadata`, {
        policy: { ...testPolicy(), isBlocked: (ip) => ip === '169.254.169.254' },
      }),
    ).rejects.toThrow(/blocked/i);
  });

  it('refuses a hostname that resolves to a blocked address', async () => {
    const port = new URL(base).port;
    await expect(
      safeFetchText(`http://localhost:${port}/gz`, { policy: testPolicy(['127.0.0.1', '::1']) }),
    ).rejects.toThrow(/blocked/i);
  });

  it('stops after too many redirects', async () => {
    routes.set('/loop', (res) => res.writeHead(302, { location: '/loop' }).end());

    await expect(safeFetchText(`${base}/loop`, { policy: testPolicy() })).rejects.toThrow(/redirect/i);
  });

  it('returns the first maxBytes of a body over the size cap', async () => {
    routes.set('/big', (res) => {
      res.writeHead(200, { 'content-type': 'text/plain' });
      res.end('x'.repeat(10_000));
    });

    const page = await safeFetchText(`${base}/big`, { policy: testPolicy(), maxBytes: 1_000 });

    expect(page.body.length).toBe(1_000);
    expect(page.truncated).toBe(true);
  });

  it('caps a gzip bomb by decoded size, not wire size', async () => {
    const bomb = gzipSync(Buffer.alloc(20_000_000));
    routes.set('/bomb', (res) => {
      res.writeHead(200, { 'content-type': 'text/plain', 'content-encoding': 'gzip' });
      res.end(bomb);
    });

    const page = await safeFetchText(`${base}/bomb`, { policy: testPolicy(), maxBytes: 1_000 });

    expect(bomb.length).toBeLessThan(1_000_000);
    expect(page.body.length).toBe(1_000);
  });

  it('times out a gzipped body that stalls mid-stream', async () => {
    routes.set('/stall-gz', (res) => {
      res.writeHead(200, { 'content-type': 'text/plain', 'content-encoding': 'gzip' });
      res.write(gzipSync('partial').subarray(0, 10)); // then never finish
    });

    const started = Date.now();
    await expect(
      safeFetchText(`${base}/stall-gz`, { policy: testPolicy(), timeoutMs: 300 }),
    ).rejects.toThrow();
    expect(Date.now() - started).toBeLessThan(2_000);
  });

  it('decodes a content-encoding header regardless of case', async () => {
    routes.set('/GZ', (res) => {
      res.writeHead(200, { 'content-type': 'text/html', 'content-encoding': 'GZIP' });
      res.end(gzipSync('<p>upper</p>'));
    });

    const page = await safeFetchText(`${base}/GZ`, { policy: testPolicy() });

    expect(page.body).toBe('<p>upper</p>');
  });

  it('refuses an unknown content-encoding instead of returning raw bytes', async () => {
    routes.set('/zstd', (res) => {
      res.writeHead(200, { 'content-type': 'text/plain', 'content-encoding': 'zstd' });
      res.end('\x28\xb5\x2f\xfd');
    });

    await expect(safeFetchText(`${base}/zstd`, { policy: testPolicy() })).rejects.toThrow(/encoding/i);
  });

  it('does not reuse a pooled socket that skipped the address check', async () => {
    const port = new URL(base).port;
    // An unrelated keep-alive request leaves a free localhost socket in the global agent.
    await new Promise<void>((resolve, reject) => {
      http.get(`http://localhost:${port}/gz`, (res) => res.resume().on('end', resolve)).on('error', reject);
    });

    await expect(
      safeFetchText(`http://localhost:${port}/gz`, { policy: testPolicy(['127.0.0.1', '::1']) }),
    ).rejects.toThrow(/blocked/i);
  });

  it('does not name the blocked internal address in the error', async () => {
    const port = new URL(base).port;
    const error = await safeFetchText(`http://localhost:${port}/gz`, {
      policy: testPolicy(['127.0.0.1', '::1']),
    }).then(
      () => null,
      (e: Error) => e.message,
    );

    expect(error).toMatch(/blocked/i);
    expect(error).not.toMatch(/127\.0\.0\.1|::1/);
  });
});
