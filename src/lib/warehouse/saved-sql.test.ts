import { beforeEach, describe, expect, it, vi } from 'vitest';
import type { RunConnection } from './run-connections';
import { savedSqlDialect } from './saved-sql';

const connections = vi.hoisted(() => ({ list: [] as Pick<RunConnection, 'id' | 'dialect' | 'default'>[] }));
const unsetSavedSqlFollowsDefault = vi.hoisted(() => vi.fn(async (): Promise<boolean> => false));
vi.mock('./run-connections', async (importOriginal) => ({
  ...(await importOriginal<typeof import('./run-connections')>()),
  listRunConnections: async () => connections.list,
}));
vi.mock('./pin-off-snowflake-defaults', () => ({ unsetSavedSqlFollowsDefault }));

const POSTGRES_DEFAULT = [
  { id: 'app_db', dialect: 'postgres', default: true },
  { id: 'finance', dialect: 'snowflake', default: false },
] as const;

beforeEach(() => {
  connections.list = [...POSTGRES_DEFAULT];
  unsetSavedSqlFollowsDefault.mockReset().mockResolvedValue(false);
});

describe('savedSqlDialect', () => {
  it("answers Snowflake for SQL with no connection on a Postgres default until the one-time pin has run, then the default's", async () => {
    expect(await savedSqlDialect('org-1', undefined)).toBe('snowflake');
    expect(await savedSqlDialect('org-1', null)).toBe('snowflake');
    unsetSavedSqlFollowsDefault.mockResolvedValue(true);
    expect(await savedSqlDialect('org-1', undefined)).toBe('postgres');
  });

  it('answers the recorded connection without reading the pin', async () => {
    expect(await savedSqlDialect('org-1', 'app_db')).toBe('postgres');
    expect(await savedSqlDialect('org-1', 'finance')).toBe('snowflake');
    expect(unsetSavedSqlFollowsDefault).not.toHaveBeenCalled();
  });

  it('answers Snowflake for a connection that is not found, without reading the pin', async () => {
    expect(await savedSqlDialect('org-1', 'gone')).toBe('snowflake');
    expect(unsetSavedSqlFollowsDefault).not.toHaveBeenCalled();
  });

  it('answers Snowflake with no connection and no enabled default, without reading the pin', async () => {
    connections.list = [{ id: 'app_db', dialect: 'postgres', default: false }];
    unsetSavedSqlFollowsDefault.mockResolvedValue(true);
    expect(await savedSqlDialect('org-1', undefined)).toBe('snowflake');
    expect(unsetSavedSqlFollowsDefault).not.toHaveBeenCalled();
  });

  it('does not read the pin when the default is Snowflake', async () => {
    connections.list = [{ id: 'finance', dialect: 'snowflake', default: true }];
    expect(await savedSqlDialect('org-1', undefined)).toBe('snowflake');
    expect(unsetSavedSqlFollowsDefault).not.toHaveBeenCalled();
  });

  it('answers Snowflake when the pin cannot be read', async () => {
    unsetSavedSqlFollowsDefault.mockRejectedValue(new Error('db down'));
    vi.spyOn(console, 'error').mockImplementation(() => {});
    expect(await savedSqlDialect('org-1', undefined)).toBe('snowflake');
  });
});
