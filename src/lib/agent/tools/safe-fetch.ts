import dns from 'node:dns';
import http from 'node:http';
import https from 'node:https';
import net from 'node:net';
import zlib from 'node:zlib';
import { pipeline, type Readable } from 'node:stream';

/**
 * Server-side fetch for URLs the agent chooses. The model can be steered by
 * text in fetched pages or warehouse rows, so every hop must land on a public
 * address: the check runs in the socket's DNS lookup (so a hostname can't
 * resolve public when checked and internal when connected), on IP-literal
 * hosts, and again on every redirect.
 */

const BLOCKED = new net.BlockList();
for (const [subnet, prefix] of [
  ['0.0.0.0', 8], // "this" network
  ['10.0.0.0', 8], // RFC1918
  ['100.64.0.0', 10], // CGNAT
  ['127.0.0.0', 8], // loopback
  ['169.254.0.0', 16], // link-local, cloud metadata
  ['172.16.0.0', 12], // RFC1918
  ['192.0.0.0', 24], // IETF protocol assignments
  ['192.168.0.0', 16], // RFC1918
  ['198.18.0.0', 15], // benchmarking
  ['224.0.0.0', 4], // multicast
  ['240.0.0.0', 4], // reserved, broadcast
] as const) {
  BLOCKED.addSubnet(subnet, prefix, 'ipv4');
}
for (const [subnet, prefix] of [
  ['::', 96], // unspecified, loopback, IPv4-compatible (::a.b.c.d)
  ['::ffff:0:0:0', 96], // IPv4-translated
  ['64:ff9b::', 96], // NAT64: embeds an IPv4 address
  ['64:ff9b:1::', 48], // local-use NAT64
  ['2001::', 32], // Teredo: tunnels to an embedded IPv4 address
  ['2002::', 16], // 6to4: embeds an IPv4 address
  ['100::', 64], // discard
  ['fc00::', 7], // unique local
  ['fe80::', 10], // link-local
  ['ff00::', 8], // multicast
] as const) {
  BLOCKED.addSubnet(subnet, prefix, 'ipv6');
}
// IPv4-mapped IPv6 (::ffff:a.b.c.d) needs no rule: BlockList checks it
// against the IPv4 subnets above. A ::ffff:0:0/96 rule would block all IPv4.

export function isBlockedAddress(ip: string): boolean {
  const family = net.isIP(ip);
  if (family === 0) return true;
  return BLOCKED.check(ip, family === 4 ? 'ipv4' : 'ipv6');
}

export interface FetchPolicy {
  isBlocked: (ip: string) => boolean;
  allowedPorts: ReadonlySet<number>;
}

const DEFAULT_POLICY: FetchPolicy = {
  isBlocked: isBlockedAddress,
  allowedPorts: new Set([80, 443]),
};

export interface SafeFetchOptions {
  policy?: FetchPolicy;
  headers?: Record<string, string>;
  timeoutMs?: number;
  maxBytes?: number;
  maxRedirects?: number;
}

export interface FetchedPage {
  status: number;
  contentType: string;
  body: string;
  truncated: boolean;
  finalUrl: string;
}

const REDIRECT_STATUSES = new Set([301, 302, 303, 307, 308]);

function assertAllowedTarget(url: URL, policy: FetchPolicy): void {
  if (url.protocol !== 'http:' && url.protocol !== 'https:') {
    throw new Error(`Unsupported URL scheme ${url.protocol} — only http and https are allowed`);
  }
  // IP-literal hosts never reach the lookup hook, so check them here.
  const host = url.hostname.replace(/^\[|\]$/g, '');
  if (net.isIP(host) && policy.isBlocked(host)) {
    throw new Error(`Blocked: ${host} is a private or internal address`);
  }
  const port = url.port ? Number(url.port) : url.protocol === 'https:' ? 443 : 80;
  if (!policy.allowedPorts.has(port)) {
    throw new Error(`Port ${port} is not allowed — only standard web ports are`);
  }
}

function guardedLookup(policy: FetchPolicy): net.LookupFunction {
  return (hostname, options, callback) => {
    dns.lookup(hostname, { ...options, all: true }, (err, addresses) => {
      if (err) return callback(err, '', 0);
      const blocked = addresses.find((a) => policy.isBlocked(a.address));
      if (blocked) {
        // Don't echo the resolved address: the model sees this text and could
        // be steered into mapping internal DNS with it.
        return callback(new Error(`Blocked: ${hostname} resolves to a private or internal address`), '', 0);
      }
      // Node asks for every address when it races IPv4/IPv6 (autoSelectFamily).
      if (options.all) return (callback as unknown as (e: null, a: dns.LookupAddress[]) => void)(null, addresses);
      const [first] = addresses;
      if (!first) return callback(new Error(`No address found for ${hostname}`), '', 0);
      callback(null, first.address, first.family);
    });
  };
}

function decoder(res: http.IncomingMessage): zlib.Gunzip | zlib.Inflate | zlib.BrotliDecompress | null {
  const encoding = (res.headers['content-encoding'] ?? '').trim().toLowerCase();
  switch (encoding) {
    case '':
    case 'identity':
      return null;
    case 'gzip':
    case 'x-gzip':
      return zlib.createGunzip();
    case 'deflate':
      return zlib.createInflate();
    case 'br':
      return zlib.createBrotliDecompress();
    default:
      throw new Error(`Unsupported content-encoding: ${encoding}`);
  }
}

// Fresh connection per request, no pooling: a pooled socket is keyed by
// host:port only, so reusing one would skip the connect-time address check.
// An explicit agent also keeps env-configured proxies (Node 24
// NODE_USE_ENV_PROXY) from routing around the lookup hook.
const HTTP_AGENT = new http.Agent({ keepAlive: false });
const HTTPS_AGENT = new https.Agent({ keepAlive: false });

function request(
  url: URL,
  policy: FetchPolicy,
  headers: Record<string, string>,
  signal: AbortSignal,
): Promise<http.IncomingMessage> {
  const [client, agent] = url.protocol === 'https:' ? [https, HTTPS_AGENT] : [http, HTTP_AGENT];
  return new Promise((resolve, reject) => {
    const req = client.request(url, { headers, agent, lookup: guardedLookup(policy), signal }, resolve);
    req.on('error', reject);
    req.end();
  });
}

async function readBody(
  res: http.IncomingMessage,
  maxBytes: number,
  signal: AbortSignal,
): Promise<{ body: string; truncated: boolean }> {
  const decode = decoder(res);
  // pipeline forwards errors and aborts to the decoder; a bare pipe() leaves
  // it waiting forever when the socket stalls or drops mid-body.
  const stream: Readable = decode ? pipeline(res, decode, () => {}) : res;
  const onAbort = () => res.destroy(signal.reason instanceof Error ? signal.reason : new Error('Request aborted'));
  signal.addEventListener('abort', onAbort, { once: true });
  const chunks: Buffer[] = [];
  let total = 0;
  let truncated = false;
  try {
    // Count decoded bytes so a small compressed body can't expand past the cap.
    for await (const chunk of stream) {
      const buf: Buffer = chunk;
      if (total + buf.length > maxBytes) {
        chunks.push(buf.subarray(0, maxBytes - total));
        truncated = true;
        break;
      }
      chunks.push(buf);
      total += buf.length;
    }
  } finally {
    signal.removeEventListener('abort', onAbort);
    res.destroy();
  }
  return { body: Buffer.concat(chunks).toString('utf8'), truncated };
}

export async function safeFetchText(rawUrl: string, options: SafeFetchOptions = {}): Promise<FetchedPage> {
  const {
    policy = DEFAULT_POLICY,
    headers = {},
    timeoutMs = 15_000,
    maxBytes = 5_000_000,
    maxRedirects = 5,
  } = options;
  const signal = AbortSignal.timeout(timeoutMs);
  const requestHeaders = { 'Accept-Encoding': 'gzip, deflate, br', ...headers };

  let url = new URL(rawUrl);
  for (let hop = 0; hop <= maxRedirects; hop++) {
    assertAllowedTarget(url, policy);
    const res = await request(url, policy, requestHeaders, signal);
    const location = res.headers.location;
    if (REDIRECT_STATUSES.has(res.statusCode ?? 0) && location) {
      // Drop the redirect body rather than draining it: it could be endless.
      res.destroy();
      url = new URL(location, url);
      continue;
    }
    const { body, truncated } = await readBody(res, maxBytes, signal);
    return {
      status: res.statusCode ?? 0,
      contentType: res.headers['content-type'] ?? '',
      body,
      truncated,
      finalUrl: url.toString(),
    };
  }
  throw new Error(`Too many redirects (more than ${maxRedirects})`);
}
