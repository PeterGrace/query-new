import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { Auth } from '@auth/core';
import type { NextAuthConfig } from 'next-auth';
import type { AuthSettings } from './config';

/**
 * Setup-link sign-in end to end: src/auth.ts's real config run by Auth.js.
 * Using the link makes its address owner inside authorize, which is what lets
 * a first-run install admit it; the callbacks must see that change. Mocked:
 * the sign-in settings, the link's redemption (./setup.test.ts) and profiles.
 */

const { nextAuth } = vi.hoisted(() => ({
  nextAuth: vi.fn((_config: (req?: Request) => Promise<NextAuthConfig>) => ({ handlers: {}, auth: vi.fn(), signIn: vi.fn(), signOut: vi.fn() })),
}));
vi.mock('next-auth', () => ({ default: nextAuth }));

let settings: AuthSettings;
let settingsUnreadable = false;
vi.mock('@/lib/auth/config', () => ({
  getAuthSettings: async () => {
    if (settingsUnreadable) throw new Error('database down');
    return settings;
  },
}));
const owned = (owner: string): AuthSettings => ({ source: 'first-run', allowedEmailDomains: [], allowedEmails: [owner], providers: [], warnings: [] });
const redeemSetupLink = vi.fn(async (token: unknown, email: unknown) => {
  if (token !== 'good' || typeof email !== 'string') return 'invalid' as const;
  settings = owned(email);
  return { email };
});
const getFirstRunOwners = vi.fn(async (): Promise<string[]> => []);
vi.mock('@/lib/auth/setup', () => ({
  redeemSetupLink: (token: unknown, email: unknown) => redeemSetupLink(token, email),
  getFirstRunOwners: () => getFirstRunOwners(),
}));
vi.mock('@/lib/admin', () => ({ isDisabled: async () => false }));
vi.mock('@/lib/roles/bootstrap', () => ({ bootstrapRoles: async () => 'initialised' }));
vi.mock('@/lib/roles/members', () => ({ acceptPendingMember: async () => null }));

await import('@/auth');
const configFor = nextAuth.mock.calls[0][0];

const ORIGIN = 'http://localhost:3000';
const SECRET = 'test-secret-test-secret-test-secret';

async function handle(req: Request): Promise<Response> {
  const config = await configFor(req);
  return Auth(req, { ...config, secret: SECRET, trustHost: true, basePath: '/api/auth' });
}

const cookiesOf = (res: Response) => res.headers.getSetCookie().map((c) => c.split(';')[0]).join('; ');

/** POSTs the /setup form; returns the response. */
async function postSetupForm(token: string, email: string): Promise<Response> {
  const csrf = await handle(new Request(`${ORIGIN}/api/auth/csrf`));
  const { csrfToken } = (await csrf.json()) as { csrfToken: string };
  return handle(
    new Request(`${ORIGIN}/api/auth/callback/setup`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/x-www-form-urlencoded', 'X-Auth-Return-Redirect': '1', cookie: cookiesOf(csrf) },
      body: new URLSearchParams({ token, email, csrfToken, callbackUrl: '/' }),
    }),
  );
}

const setsSession = (res: Response) =>
  res.headers.getSetCookie().some((c) => c.startsWith('authjs.session-token=') && !c.startsWith('authjs.session-token=;'));

/** POSTs the /setup form; returns whether a session cookie was set. */
async function useSetupLink(token: string, email: string): Promise<boolean> {
  return setsSession(await postSetupForm(token, email));
}

/**
 * Signs in through the link while every later read still returns the
 * settings from before setup (another replica's cache, or the last good
 * settings served through a DB blip), then refreshes the session. Returns
 * the signed-in email, or null once the session is gone.
 */
async function refreshAfterStaleSetup(): Promise<string | null> {
  redeemSetupLink.mockImplementationOnce(async (_token: unknown, email: unknown) => ({ email: email as string }));
  const signedIn = await postSetupForm('good', 'owner@acme.com');
  expect(setsSession(signedIn)).toBe(true);
  const res = await handle(new Request(`${ORIGIN}/api/auth/session`, { headers: { cookie: cookiesOf(signedIn) } }));
  const body = (await res.json()) as { user?: { email?: string } } | null;
  return body?.user?.email ?? null;
}

beforeEach(() => {
  settings = { source: 'first-run', allowedEmailDomains: [], allowedEmails: [], providers: [{ type: 'setup' }], warnings: [] };
  settingsUnreadable = false;
  redeemSetupLink.mockClear();
  getFirstRunOwners.mockReset().mockResolvedValue([]);
  vi.spyOn(console, 'error').mockImplementation(() => {});
});
afterEach(() => vi.restoreAllMocks());

describe('setup-link sign-in', () => {
  it('signs in the address the link just made owner', async () => {
    expect(await useSetupLink('good', 'owner@acme.com')).toBe(true);
    expect(redeemSetupLink).toHaveBeenCalledWith('good', 'owner@acme.com');
  });

  it('signs in the new owner even when the settings cannot be read once the link is used', async () => {
    redeemSetupLink.mockImplementationOnce(async (_token: unknown, email: unknown) => {
      settingsUnreadable = true;
      return { email: email as string };
    });
    expect(await useSetupLink('good', 'owner@acme.com')).toBe(true);
  });

  it('signs nobody in with a bad link', async () => {
    expect(await useSetupLink('bad', 'owner@acme.com')).toBe(false);
  });

  it('keeps the new owner signed in when a refresh still sees the settings from before setup', async () => {
    getFirstRunOwners.mockResolvedValue(['owner@acme.com']);
    expect(await refreshAfterStaleSetup()).toBe('owner@acme.com');
  });

  it('keeps the session when those settings deny it and the owners cannot be read', async () => {
    getFirstRunOwners.mockRejectedValue(new Error('database down'));
    expect(await refreshAfterStaleSetup()).toBe('owner@acme.com');
  });

  it('ends the session once the address is no longer an owner', async () => {
    expect(await refreshAfterStaleSetup()).toBeNull();
  });
});
