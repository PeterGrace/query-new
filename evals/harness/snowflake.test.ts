import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import type snowflake from 'snowflake-sdk';

// getEvalConnection caches its connection per process, so each test loads a fresh module.
const { getDefaultCredentials, getOrCreateConnection } = vi.hoisted(() => ({
  getDefaultCredentials: vi.fn(),
  getOrCreateConnection: vi.fn(),
}));
vi.mock('@/lib/warehouse/adapters/snowflake/resolve', () => ({ getDefaultCredentials }));
vi.mock('@/lib/warehouse/adapters/snowflake/session-connection', () => ({ getOrCreateConnection }));
// Loaded once while the file is collected, so the first test's fresh import doesn't pay for the cold module graph.
await import('./snowflake');

const connection = { id: 'conn' } as unknown as snowflake.Connection;
const ENV = ['SNOWFLAKE_ACCOUNT', 'SNOWFLAKE_USERNAME', 'SNOWFLAKE_TOKEN', 'SNOWFLAKE_PASSWORD', 'SNOWFLAKE_WAREHOUSE', 'SNOWFLAKE_DATABASE', 'SNOWFLAKE_SCHEMA'];

async function connect() {
  const { getEvalConnection } = await import('./snowflake');
  return getEvalConnection();
}

beforeEach(() => {
  vi.resetModules();
  getDefaultCredentials.mockReset();
  getOrCreateConnection.mockReset().mockResolvedValue(connection);
  vi.stubEnv('EVAL_WAREHOUSE', '');
  for (const name of ENV) vi.stubEnv(name, '');
});
afterEach(() => {
  vi.unstubAllEnvs();
});

describe('getEvalConnection', () => {
  it('connects with the SNOWFLAKE_* env by default', async () => {
    vi.stubEnv('SNOWFLAKE_ACCOUNT', 'acct');
    vi.stubEnv('SNOWFLAKE_USERNAME', 'user');
    vi.stubEnv('SNOWFLAKE_TOKEN', 'pat');
    vi.stubEnv('SNOWFLAKE_DATABASE', 'REPORTING');
    await expect(connect()).resolves.toBe(connection);
    expect(getOrCreateConnection).toHaveBeenCalledWith('eval-harness', expect.objectContaining({ account: 'acct', username: 'user', token: 'pat', database: 'REPORTING' }));
    expect(getDefaultCredentials).not.toHaveBeenCalled();
  });

  it('is null without SNOWFLAKE_* credentials', async () => {
    await expect(connect()).resolves.toBeNull();
    expect(getOrCreateConnection).not.toHaveBeenCalled();
  });

  it("connects with the saved org config's warehouse when EVAL_WAREHOUSE=org-config", async () => {
    vi.stubEnv('EVAL_WAREHOUSE', 'org-config');
    vi.stubEnv('SNOWFLAKE_ACCOUNT', 'acct');
    vi.stubEnv('SNOWFLAKE_USERNAME', 'user');
    vi.stubEnv('SNOWFLAKE_TOKEN', 'pat');
    const saved = { account: 'acme-acct', username: 'SVC', token: 'acme-pat', database: 'ACME_FREIGHT', role: 'QN_ACME_RO' };
    getDefaultCredentials.mockResolvedValue(saved);
    await expect(connect()).resolves.toBe(connection);
    expect(getOrCreateConnection).toHaveBeenCalledWith('eval-harness', saved);
  });
});
