import { describe, expect, it } from 'vitest';
import { mcpServerSlug, mcpServerToolPrefix, mcpSlugOfTool } from './mcp-servers';
import { OrgYamlSchema } from './schema';

/** Names of the generic MCP connector's servers, and integrations.mcp's validation. */

describe('mcpServerSlug', () => {
  it.each([
    ['Acme Docs', 'acmedocs'],
    ['Café_Search-2', 'cafesearch2'],
    ['a very long server name indeed, too long', 'averylongservername'.padEnd(20, 'i').slice(0, 20)],
    ['!!!', ''],
  ])('%s → %s', (name, slug) => {
    expect(mcpServerSlug(name)).toBe(slug);
  });

  it('maps a tool name back to the one server whose slug it starts with', () => {
    expect(mcpServerToolPrefix('acmedocs')).toBe('mcp_acmedocs_');
    expect(mcpSlugOfTool('mcp_acmedocs_search_pages')).toBe('acmedocs');
    expect(mcpSlugOfTool('mcp__x')).toBeNull();
    expect(mcpSlugOfTool('bolt_list_projects')).toBeNull();
  });
});

describe('integrations.mcp', () => {
  const parse = (mcp: unknown) => OrgYamlSchema.safeParse({ integrations: { mcp } });
  const paths = (mcp: unknown) => parse(mcp).error?.issues.map((i) => `${i.path.join('.')}: ${i.message}`) ?? [];
  const server = (extra: Record<string, unknown> = {}) => ({ name: 'Acme Docs', url: 'https://mcp.acme.com/mcp', ...extra });

  it('takes several named servers, with or without a credential', () => {
    const result = parse({ servers: [server(), server({ name: 'Tickets', tokenRef: 'secret:TICKETS', authHeader: 'X-API-Key', allowWrites: true })] });
    expect(result.success).toBe(true);
    expect(result.data?.integrations.mcp?.servers.map((s) => s.enabled)).toEqual([true, true]);
  });

  it('requires a server when enabled', () => {
    expect(paths({})).toEqual(['integrations.mcp.servers: Required when the integration is enabled']);
    expect(parse({ enabled: false }).success).toBe(true);
  });

  it('refuses two names with the same slug: their tools would share names', () => {
    expect(paths({ servers: [server(), server({ name: 'acme-docs' })] })).toEqual([
      'integrations.mcp.servers.1.name: Names the same tools as servers[0] (mcp_acmedocs_*): pick a name with other letters or digits',
    ]);
  });

  it.each([
    [{ name: '???' }, 'integrations.mcp.servers.0.name: Must contain a letter or digit'],
    [{ url: 'http://mcp.acme.com/mcp' }, 'integrations.mcp.servers.0.url'],
    [{ url: 'https://user:pw@mcp.acme.com/mcp' }, 'integrations.mcp.servers.0.url'],
    // An env ref would send one of the deployment's keys to a host the admin picks.
    [{ tokenRef: 'env:ANTHROPIC_API_KEY' }, 'integrations.mcp.servers.0.tokenRef: Must be a "secret:NAME" ref: a token saved as an org secret'],
    [{ authHeader: 'X-API-Key' }, 'integrations.mcp.servers.0.authHeader: Needs tokenRef'],
    [{ tokenRef: 'secret:T', authHeader: 'Mcp-Session-Id' }, 'integrations.mcp.servers.0.authHeader: This header is set by the MCP transport'],
    [{ tokenRef: 'secret:T', authHeader: 'X Key' }, 'integrations.mcp.servers.0.authHeader: Must be a header name: letters, digits and "-"'],
    [{ tokenRef: 'secret:BOLT_MCP_OAUTH.org-1' }, 'integrations.mcp.servers.0.tokenRef'],
  ])('refuses %j', (extra, issue) => {
    expect(paths({ servers: [server(extra)] }).some((p) => p.startsWith(issue))).toBe(true);
  });

  it('caps the list at 10 servers', () => {
    const servers = Array.from({ length: 11 }, (_, i) => server({ name: `Server ${i}` }));
    expect(parse({ servers }).success).toBe(false);
  });
});
