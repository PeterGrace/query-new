import { beforeEach, describe, expect, it, vi } from 'vitest';
import type { Adapter } from 'next-auth/adapters';

// Single use and expiry through Auth.js are email-link-flow.test.ts's; this
// pins the adapter's own contract.

let queries: string[] = [];
vi.mock('@/lib/db', async () => {
  const { drizzle } = await import('drizzle-orm/node-postgres');
  const client = { query: async (q: { text: string }) => (queries.push(q.text), { rows: [], rowCount: 0 }) };
  return { db: drizzle({ client: client as never }) };
});

const { emailLinkAdapter } = await import('./email-link-adapter');

beforeEach(() => {
  queries = [];
});

describe('emailLinkAdapter', () => {
  it('sweeps expired links before storing a new one', async () => {
    const token = { identifier: 'bob@acme.com', token: 'hash', expires: new Date('2026-11-02T10:15:00Z') };
    expect(await emailLinkAdapter.createVerificationToken(token)).toBe(token);
    expect(queries).toEqual([
      expect.stringMatching(/^delete from "app"."auth_verification_tokens" where .*"expires" < \$1$/),
      expect.stringMatching(/^insert into "app"."auth_verification_tokens"/),
    ]);
  });

  it('consumes a link in one delete matching both address and hash', async () => {
    expect(await emailLinkAdapter.useVerificationToken({ identifier: 'bob@acme.com', token: 'hash' })).toBeNull();
    expect(queries).toEqual([
      expect.stringMatching(/^delete from .* where \(.*"identifier" = \$1 and .*"token_hash" = \$2\) returning/),
    ]);
  });

  it('matches nothing for a link without an address', async () => {
    expect(await emailLinkAdapter.useVerificationToken({ identifier: '', token: 'hash' })).toBeNull();
    expect(queries).toEqual([]);
  });

  it('keeps no users, so other sign-in methods come out as without an adapter', async () => {
    // getUserByEmail finding someone would make Auth.js refuse OAuth sign-ins (OAuthAccountNotLinked).
    // Called the way Auth.js calls them.
    const adapter: Adapter = emailLinkAdapter;
    expect(await adapter.getUserByEmail!('bob@acme.com')).toBeNull();
    expect(await adapter.getUser!('id')).toBeNull();
    expect(await adapter.getUserByAccount!({ provider: 'google', providerAccountId: '1' })).toBeNull();
    // Auth.js signs in with what createUser returns: the provider's own user, id included.
    const user = { id: 'google-sub', email: 'bob@acme.com', emailVerified: null };
    expect(await emailLinkAdapter.createUser(user)).toBe(user);
    expect(queries).toEqual([]);
  });
});
