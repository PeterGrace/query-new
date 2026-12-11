import { describe, expect, it } from 'vitest';
import { unstable_getResponseFromNextConfig } from 'next/experimental/testing/server';
import nextConfig from '../../../next.config';

const response = (path: string) => unstable_getResponseFromNextConfig({
  url: `https://query.example${path}`,
  nextConfig,
});

describe('browser response headers', () => {
  it.each(['/', '/login', '/settings/admin', '/workflows/w/s', '/share/s', '/dashboard/d', '/paper/p', '/api/fonts/f/file', '/api', '/_next/static/app.js'])('sets baseline headers on %s', async (path) => {
    const { headers } = await response(path);
    expect(headers.get('X-Content-Type-Options')).toBe('nosniff');
    expect(headers.get('Referrer-Policy')).toBe('strict-origin-when-cross-origin');
    expect(headers.get('Permissions-Policy')).toBe('camera=(), microphone=(self), geolocation=()');
    expect(headers.has('Strict-Transport-Security')).toBe(false);
  });

  it.each(['/', '/login', '/signup', '/settings/admin', '/chat/s', '/workflows/w/s', '/dashboard', '/dashboard/', '/paper', '/share', '/dashboardish', '/paperwork', '/shareholder'])('limits framing of %s without a resource CSP', async (path) => {
    const { headers } = await response(path);
    expect(headers.get('Content-Security-Policy')).toBe("frame-ancestors 'self'");
    expect(headers.get('X-Frame-Options')).toBe('SAMEORIGIN');
  });

  it.each(['/share/s', '/dashboard/d', '/dashboard/share/token', '/paper/p', '/api', '/api/papers/p/assets/a'])('does not add framing restrictions to %s', async (path) => {
    const { headers } = await response(path);
    expect(headers.has('Content-Security-Policy')).toBe(false);
    expect(headers.has('X-Frame-Options')).toBe(false);
  });

  it.each(['/', '/workflows/w/s', '/share/s', '/dashboard/d', '/paper/p'])('preserves WebContainer isolation on %s', async (path) => {
    const { headers } = await response(path);
    expect(headers.get('Cross-Origin-Embedder-Policy')).toBe('credentialless');
    expect(headers.get('Cross-Origin-Opener-Policy')).toBe('same-origin');
  });

  it('does not add document isolation headers to API assets', async () => {
    const { headers } = await response('/api/fonts/f/file');
    expect(headers.has('Cross-Origin-Embedder-Policy')).toBe(false);
    expect(headers.has('Cross-Origin-Opener-Policy')).toBe(false);
  });
});
