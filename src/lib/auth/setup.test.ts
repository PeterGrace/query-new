import { createHash } from 'node:crypto';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { SINGLE_ORG_ID } from '@/lib/db/schema';
import type { EmailTemplate } from '@/lib/email/templates';
import type { AuthSettings } from './config';

/**
 * The first-run setup link: issued only while setup is open, stored hashed,
 * used once, and making its address owner under the role lock. Runs the
 * module's real SQL against a fake pg client holding the two tables it
 * touches; the sign-in settings, caches and email sender are mocked.
 */

let settings: AuthSettings;
const invalidateAuthSettingsCache = vi.fn();
vi.mock('./config', () => ({ getAuthSettings: async () => settings, invalidateAuthSettingsCache }));
const invalidateProfileAccessCache = vi.fn();
vi.mock('@/lib/admin', () => ({ invalidateProfileAccessCache }));
vi.mock('@/lib/app-url', () => ({ getAppUrl: () => 'https://q.example' }));
let emailConfigured = false;
vi.mock('@/lib/email/settings', () => ({ getEmailStatus: async () => ({ configured: emailConfigured }) }));
const sendEmail = vi.fn(async (_orgId: string, _to: string, _template: EmailTemplate) => ({ id: 'm1' }));
vi.mock('@/lib/email/send', () => ({ sendEmail: (orgId: string, to: string, t: EmailTemplate) => sendEmail(orgId, to, t) }));

type TokenRow = { identifier: string; token_hash: string; expires: Date };
type ProfileRow = { email: string; role: string; disabled: boolean };
let tokens: TokenRow[] = [];
let profiles: ProfileRow[] = [];
let executed: string[] = [];

vi.mock('@/lib/db', async () => {
  const { drizzle } = await import('drizzle-orm/node-postgres');
  const T = '"app"."auth_verification_tokens"';
  const PR = '"app"."profiles"';
  const client = {
    async query(q: string | { text: string }, values: unknown[] = []) {
      const text = typeof q === 'string' ? q : q.text;
      executed.push(text);
      const v = values as string[];
      const none = { rows: [], rowCount: 0 };
      if (text === 'begin' || text === 'commit' || text === 'rollback') return none;
      if (text.startsWith('SELECT pg_advisory_xact_lock') || text.startsWith('SELECT pg_notify')) return none;
      if (text === `select "id" from ${PR} where (${PR}."role" = $1 and ${PR}."disabled_at" is null) limit $2`) {
        return { rows: profiles.filter((p) => p.role === v[0] && !p.disabled).map((p) => [p.email]), rowCount: 1 };
      }
      if (text === `select "disabled_at" from ${PR} where ${PR}."email" = $1 limit $2`) {
        return { rows: profiles.filter((p) => p.email === v[0]).map((p) => [p.disabled ? NOW.toISOString() : null]), rowCount: 1 };
      }
      if (text === `select "email" from ${PR} where (${PR}."role" = $1 and ${PR}."disabled_at" is null)`) {
        return { rows: profiles.filter((p) => p.role === v[0] && !p.disabled).map((p) => [p.email]), rowCount: 1 };
      }
      if (text.startsWith(`insert into ${PR} `)) {
        const email = v.find((x) => typeof x === 'string' && x.includes('@'))!;
        profiles = [...profiles.filter((p) => p.email !== email), { email, role: 'owner', disabled: false }];
        return { rows: [], rowCount: 1 };
      }
      if (text.startsWith(`insert into ${T} ("identifier", "token_hash", "expires") values`)) {
        tokens.push({ identifier: v[0], token_hash: v[1], expires: new Date(v[2]) });
        return { rows: [], rowCount: 1 };
      }
      if (text === `delete from ${T} where (${T}."identifier" = $1 and ${T}."expires" < $2)`) {
        tokens = tokens.filter((r) => !(r.identifier === v[0] && r.expires < new Date(v[1])));
        return none;
      }
      if (text === `delete from ${T} where ${T}."identifier" = $1`) {
        tokens = tokens.filter((r) => r.identifier !== v[0]);
        return none;
      }
      const match = (r: TokenRow) => r.identifier === v[0] && r.token_hash === v[1] && r.expires > new Date(v[2]);
      const where = `where (${T}."identifier" = $1 and ${T}."token_hash" = $2 and ${T}."expires" > $3)`;
      if (text === `select "expires" from ${T} ${where} limit $4`) {
        return { rows: tokens.filter(match).map((r) => [r.expires.toISOString()]), rowCount: 1 };
      }
      if (text === `delete from ${T} ${where} returning "identifier"`) {
        const hit = tokens.filter(match);
        tokens = tokens.filter((r) => !hit.includes(r));
        return { rows: hit.map((r) => [r.identifier]), rowCount: hit.length };
      }
      throw new Error(`unexpected SQL: ${text}`);
    },
  };
  return { db: drizzle({ client: client as never }) };
});

const { announceSetupLink, getFirstRunOwners, getSetupLinkStatus, hashSetupToken, issueSetupLink, redeemSetupLink, SETUP_IDENTIFIER } =
  await import('./setup');

const NOW = new Date('2026-11-06T12:00:00Z');
const HOUR = 3_600_000;
const open = (): AuthSettings => ({ source: 'first-run', allowedEmailDomains: [], allowedEmails: [], providers: [{ type: 'setup' }], warnings: [] });
const closed = (): AuthSettings => ({ source: 'first-run', allowedEmailDomains: [], allowedEmails: ['owner@acme.com'], providers: [], warnings: [] });
const sha256 = (s: string) => createHash('sha256').update(s).digest('hex');
const tokenOf = (url: string) => new URL(url).searchParams.get('token')!;
const link = (token: string, expires: Date) => tokens.push({ identifier: SETUP_IDENTIFIER, token_hash: sha256(token), expires });

beforeEach(() => {
  settings = open();
  tokens = [];
  profiles = [];
  executed = [];
  emailConfigured = false;
  sendEmail.mockReset();
  sendEmail.mockResolvedValue({ id: 'm1' });
  invalidateAuthSettingsCache.mockClear();
  invalidateProfileAccessCache.mockClear();
  vi.spyOn(console, 'log').mockImplementation(() => {});
  vi.spyOn(console, 'error').mockImplementation(() => {});
});
afterEach(() => vi.restoreAllMocks());

describe('issueSetupLink', () => {
  it('mints a 32-byte token, stored only as its hash, for 24 hours', async () => {
    const url = await issueSetupLink(NOW);
    expect(url).toMatch(/^https:\/\/q\.example\/setup\?token=[A-Za-z0-9_-]{43}$/);
    expect(tokens).toEqual([{ identifier: 'setup:install', token_hash: sha256(tokenOf(url!)), expires: new Date(NOW.getTime() + 24 * HOUR) }]);
  });

  it('issues nothing once setup is closed', async () => {
    settings = closed();
    expect(await issueSetupLink(NOW)).toBeNull();
    expect(tokens).toEqual([]);
  });

  it('sweeps expired setup links and keeps earlier live ones', async () => {
    link('old', new Date(NOW.getTime() - 1));
    link('live', new Date(NOW.getTime() + HOUR));
    await issueSetupLink(NOW);
    expect(tokens.map((t) => t.token_hash)).toEqual([sha256('live'), expect.any(String)]);
  });
});

describe('getSetupLinkStatus', () => {
  it('is valid for a live link, invalid for an expired or unknown one, closed once there is an owner', async () => {
    link('live', new Date(NOW.getTime() + HOUR));
    link('expired', new Date(NOW.getTime() - 1));
    expect(await getSetupLinkStatus('live', NOW)).toBe('valid');
    expect(await getSetupLinkStatus('expired', NOW)).toBe('invalid');
    expect(await getSetupLinkStatus('unknown', NOW)).toBe('invalid');
    expect(await getSetupLinkStatus(undefined, NOW)).toBe('invalid');
    settings = closed();
    expect(await getSetupLinkStatus('live', NOW)).toBe('closed');
  });
});

describe('redeemSetupLink', () => {
  it('makes the typed address owner and ends every setup link', async () => {
    link('a', new Date(NOW.getTime() + HOUR));
    link('b', new Date(NOW.getTime() + HOUR));
    tokens.push({ identifier: 'someone@acme.com', token_hash: 'email-link', expires: new Date(NOW.getTime() + HOUR) });
    expect(await redeemSetupLink('a', ' Owner@Acme.com ', {}, NOW)).toEqual({ email: 'owner@acme.com' });
    expect(profiles).toEqual([{ email: 'owner@acme.com', role: 'owner', disabled: false }]);
    expect(tokens.map((t) => t.identifier)).toEqual(['someone@acme.com']);
    expect(executed[1]).toContain('pg_advisory_xact_lock');
    expect(executed.some((q) => q.startsWith('SELECT pg_notify'))).toBe(true);
    expect(invalidateAuthSettingsCache).toHaveBeenCalled();
    expect(invalidateProfileAccessCache).toHaveBeenCalled();
    expect(console.log).toHaveBeenCalledWith('[roles] Bootstrapped roles (setup link); owner: o***@acme.com');
  });

  it('signs in as BOOTSTRAP_ADMIN_EMAIL whatever is typed', async () => {
    link('a', new Date(NOW.getTime() + HOUR));
    expect(await redeemSetupLink('a', 'other@acme.com', { BOOTSTRAP_ADMIN_EMAIL: 'Boss@Gmail.com' }, NOW)).toEqual({ email: 'boss@gmail.com' });
    expect(profiles.map((p) => p.email)).toEqual(['boss@gmail.com']);
  });

  it('refuses an expired link', async () => {
    link('a', new Date(NOW.getTime() - 1));
    expect(await redeemSetupLink('a', 'owner@acme.com', {}, NOW)).toBe('invalid');
    expect(profiles).toEqual([]);
  });

  it('works once: a second use finds the owner the first made', async () => {
    link('a', new Date(NOW.getTime() + HOUR));
    expect(await redeemSetupLink('a', 'owner@acme.com', {}, NOW)).toEqual({ email: 'owner@acme.com' });
    expect(await redeemSetupLink('a', 'mallory@evil.com', {}, NOW)).toBe('closed');
    expect(profiles.map((p) => p.email)).toEqual(['owner@acme.com']);
  });

  it('refuses, and keeps the link, when an owner appeared before the lock', async () => {
    link('a', new Date(NOW.getTime() + HOUR));
    profiles = [{ email: 'seeded@acme.com', role: 'owner', disabled: false }];
    expect(await redeemSetupLink('a', 'owner@acme.com', {}, NOW)).toBe('closed');
    expect(tokens).toHaveLength(1);
  });

  it('ignores a disabled owner, as setup being open does', async () => {
    link('a', new Date(NOW.getTime() + HOUR));
    profiles = [{ email: 'gone@acme.com', role: 'owner', disabled: true }];
    expect(await redeemSetupLink('a', 'owner@acme.com', {}, NOW)).toEqual({ email: 'owner@acme.com' });
  });

  it('refuses a disabled address before making it owner, and keeps the link', async () => {
    link('a', new Date(NOW.getTime() + HOUR));
    profiles = [{ email: 'owner@acme.com', role: 'member', disabled: true }];
    expect(await redeemSetupLink('a', 'owner@acme.com', {}, NOW)).toBe('invalid');
    expect(profiles).toEqual([{ email: 'owner@acme.com', role: 'member', disabled: true }]);
    expect(tokens).toHaveLength(1);
  });

  it('refuses once setup is closed, without opening a transaction', async () => {
    link('a', new Date(NOW.getTime() + HOUR));
    settings = closed();
    expect(await redeemSetupLink('a', 'owner@acme.com', {}, NOW)).toBe('closed');
    expect(executed).toEqual([]);
  });

  it('refuses a missing token or address before touching the database', async () => {
    link('a', new Date(NOW.getTime() + HOUR));
    expect(await redeemSetupLink(undefined, 'owner@acme.com', {}, NOW)).toBe('invalid');
    expect(await redeemSetupLink('a', 'not-an-email', {}, NOW)).toBe('invalid');
    expect(executed).toEqual([]);
  });

  it("accepts no email link's token: other identifiers are never setup links", async () => {
    tokens.push({ identifier: 'owner@acme.com', token_hash: hashSetupToken('a'), expires: new Date(NOW.getTime() + HOUR) });
    expect(await redeemSetupLink('a', 'owner@acme.com', {}, NOW)).toBe('invalid');
  });
});

describe('getFirstRunOwners', () => {
  it('lists active owners only', async () => {
    profiles = [
      { email: 'owner@acme.com', role: 'owner', disabled: false },
      { email: 'gone@acme.com', role: 'owner', disabled: true },
      { email: 'admin@acme.com', role: 'admin', disabled: false },
    ];
    expect(await getFirstRunOwners()).toEqual(['owner@acme.com']);
  });
});

describe('announceSetupLink', () => {
  it('prints the link', async () => {
    await announceSetupLink({});
    const printed = vi.mocked(console.log).mock.calls[0][0] as string;
    expect(printed).toContain('[setup] This install has no owner yet.');
    expect(printed).toContain(`https://q.example/setup?token=`);
    expect(sendEmail).not.toHaveBeenCalled();
  });

  it('also emails it to BOOTSTRAP_ADMIN_EMAIL when a sender is configured', async () => {
    emailConfigured = true;
    await announceSetupLink({ BOOTSTRAP_ADMIN_EMAIL: 'boss@gmail.com' });
    const url = /https:\/\/q\.example\/setup\?token=\S+/.exec(vi.mocked(console.log).mock.calls[0][0] as string)![0];
    expect(sendEmail).toHaveBeenCalledWith(SINGLE_ORG_ID, 'boss@gmail.com', expect.any(Function));
    expect(vi.mocked(console.log).mock.calls[0][0]).toContain('first owner (b***@gmail.com):');
    expect(JSON.stringify(vi.mocked(console.log).mock.calls)).not.toContain('boss@');
    const mail = sendEmail.mock.calls[0][2]({ productName: 'query.new', logoUrl: null });
    expect(mail.subject).toBe('Set up query.new');
    expect(mail.text).toContain(`Set up: ${url}`);
  });

  it('logs a failed email without throwing', async () => {
    emailConfigured = true;
    sendEmail.mockRejectedValueOnce(Object.assign(new Error('smtp down'), { name: 'EmailSendError' }));
    await expect(announceSetupLink({ BOOTSTRAP_ADMIN_EMAIL: 'boss@gmail.com' })).resolves.toBeUndefined();
    expect(console.error).toHaveBeenCalledWith('[setup] setup link not emailed: EmailSendError');
  });

  it('prints and sends nothing once setup is closed', async () => {
    settings = closed();
    emailConfigured = true;
    await announceSetupLink({ BOOTSTRAP_ADMIN_EMAIL: 'boss@gmail.com' });
    expect(console.log).not.toHaveBeenCalled();
    expect(sendEmail).not.toHaveBeenCalled();
  });
});
