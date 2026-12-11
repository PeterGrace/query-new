import { beforeEach, describe, expect, it, vi } from 'vitest';

const listRunConnections = vi.hoisted(() => vi.fn());
vi.mock('@/lib/warehouse/run-connections', () => ({ listRunConnections }));

import { OrgConfigError } from '@/lib/org-config/loader';
import { LIST_CONNECTIONS_DESCRIPTION, listConnections } from './list-connections';

const ORG = '00000000-0000-4000-8000-0000000000aa';

const conn = (id: string, extra: Record<string, unknown> = {}) => ({ id, label: id.toUpperCase(), type: 'snowflake', dialect: 'snowflake', default: false, scope: [], ...extra });

beforeEach(() => {
  listRunConnections.mockReset();
  vi.spyOn(console, 'error').mockImplementation(() => {});
});

describe('listConnections', () => {
  it("lists the org's connections with the fields a client needs, and reads them for the token's org", async () => {
    listRunConnections.mockResolvedValue([
      conn('warehouse', { default: true, description: 'Revenue and usage', scope: ['ANALYTICS.PUBLIC'] }),
      conn('app_db', { type: 'postgres', dialect: 'postgres', label: 'App DB' }),
    ]);
    const res = await listConnections(ORG);
    expect(listRunConnections).toHaveBeenCalledWith(ORG);
    expect(res.isError).toBeUndefined();
    expect(JSON.parse(res.text)).toEqual({
      connection_required: true,
      connections: [
        { id: 'warehouse', label: 'WAREHOUSE', type: 'snowflake', dialect: 'snowflake', default: true, description: 'Revenue and usage', scope: ['ANALYTICS.PUBLIC'] },
        { id: 'app_db', label: 'App DB', type: 'postgres', dialect: 'postgres', default: false, scope: [] },
      ],
    });
  });

  it('leaves out an empty description', async () => {
    listRunConnections.mockResolvedValue([conn('warehouse', { default: true, description: '' })]);
    const [c] = JSON.parse((await listConnections(ORG)).text).connections;
    expect(c).not.toHaveProperty('description');
  });

  it('does not require a connection with one, or with none', async () => {
    listRunConnections.mockResolvedValue([conn('warehouse', { default: true })]);
    expect(JSON.parse((await listConnections(ORG)).text).connection_required).toBe(false);
    listRunConnections.mockResolvedValue([]);
    expect(JSON.parse((await listConnections(ORG)).text)).toEqual({ connection_required: false, connections: [] });
  });

  it('returns only the listed fields, so a field added to RunConnection is not exposed unreviewed', async () => {
    listRunConnections.mockResolvedValue([conn('warehouse', { default: true, settings: { password: 'hunter2' }, host: 'db.internal' })]);
    const { text } = await listConnections(ORG);
    expect(text).not.toMatch(/hunter2|db\.internal/);
  });

  it("answers a config that doesn't validate in plain words, pointing at the admin and keeping the cause in the log only", async () => {
    listRunConnections.mockRejectedValue(new OrgConfigError([{ file: 'org.yaml', path: 'connections[0].host', message: 'host db.internal:5432 is not allowed' }]));
    const res = await listConnections(ORG);
    expect(res).toEqual({ text: "The org's connection settings don't validate. An org admin can fix them in Settings → Databases.", isError: true });
    expect(console.error).toHaveBeenCalled();
  });

  it('answers any other failure with just "try again": it is not the admin\'s to fix', async () => {
    listRunConnections.mockRejectedValue(new Error('connect ECONNREFUSED db.internal:5432'));
    expect(await listConnections(ORG)).toEqual({ text: "The org's connections could not be read. Try again shortly.", isError: true });
  });
});

describe('LIST_CONNECTIONS_DESCRIPTION', () => {
  it('says id is what create_paper and edit_paper take, and when it may be omitted', () => {
    expect(LIST_CONNECTIONS_DESCRIPTION).toMatch(/`id` is the value create_paper and edit_paper take as a block's `connection`/);
    expect(LIST_CONNECTIONS_DESCRIPTION).toMatch(/two or more/);
    expect(LIST_CONNECTIONS_DESCRIPTION).toMatch(/may be omitted when it has one; the top-level `connection_required` says which/);
    expect(LIST_CONNECTIONS_DESCRIPTION).toMatch(/An empty list means the org runs on the deployment's default Snowflake warehouse, if one is configured: leave `connection` out/);
  });
});
