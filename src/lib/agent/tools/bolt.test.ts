import { auth } from '@modelcontextprotocol/sdk/client/auth.js';
import { describe, expect, it, vi } from 'vitest';
import { connectorForTool } from '../connectors/registry';
import {
  allTools,
  BOLT_MCP_URL,
  boltFetch,
  boltRunFetch,
  BoltNotConnectedError,
  BoltOAuthProvider,
  BoltUnavailableError,
  boltSecretName,
  boltToolDefinitions,
  boltToolName,
  boltToolResult,
  callBoltTool,
  completeBoltAuthorization,
  coordinatedRefresh,
  forgetBoltAdmin,
  isBoltConnected,
  listBoltTools,
  MAX_LIST_PAGES,
  MAX_RESPONSE_BYTES,
  MAX_RESULT_CHARS,
  MAX_TOOL_DEFINITIONS_BYTES,
  REFRESH_SEND_TIMEOUT_MS,
  withoutBoltAdmin,
  withPending,
  type BoltOAuthState,
  type BoltStateStore,
} from './bolt';
import type { McpTool } from './mcp-tools';

let stores = 0;

function memoryStore(initial: BoltOAuthState = {}): BoltStateStore & { value: () => BoltOAuthState } {
  let state = initial;
  return {
    key: `memory-${++stores}`,
    value: () => state,
    load: async () => state,
    update: async (change) => {
      state = change(state);
      return state;
    },
    clear: async () => {
      state = {};
    },
  };
}

const LOCAL = 'http://localhost:3000/api/admin/connectors/bolt/oauth/callback';
const PROD = 'https://query.new/api/admin/connectors/bolt/oauth/callback';
const object = { type: 'object' as const, properties: {} };

describe('Bolt tool names', () => {
  it('prefix and sanitize MCP names to [A-Za-z0-9_], within 64 characters', () => {
    expect(boltToolName('list_projects')).toBe('bolt_list_projects');
    expect(boltToolName('projects.get-one')).toBe('bolt_projects_get_one');
    expect(boltToolName('x'.repeat(80))).toHaveLength(64);
  });

  it('become agent tools sorted by name, keeping their MCP name and input schema', () => {
    const schema = { type: 'object' as const, properties: { id: { type: 'string' } } };
    const readOnly = { readOnlyHint: true };
    const defs = boltToolDefinitions([
      { name: 'list_files', inputSchema: object, annotations: readOnly },
      { name: 'get_project', description: 'Get a project', inputSchema: schema, annotations: readOnly },
    ]);
    expect(defs.map((d) => d.tool.name)).toEqual(['bolt_get_project', 'bolt_list_files']);
    expect(defs[0]).toEqual({ mcpName: 'get_project', readOnly: true, tool: { name: 'bolt_get_project', description: 'Bolt (bolt.new projects): Get a project', input_schema: schema } });
  });

  it('leave out what the model provider would refuse: a duplicate name, a schema that is not an object', () => {
    const defs = boltToolDefinitions(
      [
        { name: 'a.b', inputSchema: object },
        { name: 'a_b', inputSchema: object },
        { name: 'weird', inputSchema: { type: 'string' } as never },
      ],
      { writes: true },
    );
    expect(defs.map((d) => d.mcpName)).toEqual(['a.b']);
  });

  it('leave out, with a warning, a schema with a top-level oneOf/allOf/anyOf or over 16 KB, which would fail every run', () => {
    const warn = vi.spyOn(console, 'warn').mockImplementation(() => {});
    const big = { type: 'object' as const, properties: { x: { type: 'string', description: 'x'.repeat(17_000) } } };
    const defs = boltToolDefinitions(
      [
        { name: 'one', inputSchema: { ...object, oneOf: [{ required: ['a'] }, { required: ['b'] }] } as never },
        { name: 'all', inputSchema: { ...object, allOf: [] } as never },
        { name: 'any', inputSchema: { ...object, anyOf: [] } as never },
        { name: 'big', inputSchema: big },
        { name: 'fine', inputSchema: { type: 'object', properties: { nested: { anyOf: [{ type: 'string' }, { type: 'number' }] } } } },
      ],
      { writes: true },
    );
    expect(defs.map((d) => d.mcpName)).toEqual(['fine']);
    expect(warn.mock.calls.map(([line]) => line)).toEqual([
      '[bolt] leaving out tool all: its input schema has a top-level allOf',
      '[bolt] leaving out tool any: its input schema has a top-level anyOf',
      expect.stringMatching(/^\[bolt\] leaving out tool big: its input schema is \d+ bytes$/),
      '[bolt] leaving out tool one: its input schema has a top-level oneOf',
    ]);
    warn.mockRestore();
  });

  it('leave out, with a warning, a schema that is not valid JSON Schema below the top level, keeping the other tools', () => {
    const warn = vi.spyOn(console, 'warn').mockImplementation(() => {});
    const tool = (name: string, properties: Record<string, object>): McpTool => ({ name, inputSchema: { type: 'object', properties }, annotations: { readOnlyHint: true } });
    let deep: object = { type: 'string' };
    for (let i = 0; i < 600; i++) deep = { type: 'array', items: deep };
    const defs = boltToolDefinitions([
      tool('bad_type', { project: { type: 'object', properties: { id: { type: 'bogus' } } } }),
      tool('bad_required', { q: { type: 'object', required: true } }),
      tool('tuple', { q: { type: 'array', items: [{ type: 'string' }] } }),
      tool('deep', { q: deep }),
      tool('list_projects', { q: { type: 'array', items: { anyOf: [{ type: 'string' }, { type: 'null' }] } } }),
    ]);
    expect(defs.map((d) => d.mcpName)).toEqual(['list_projects']);
    expect(warn.mock.calls.map(([line]) => line)).toEqual(
      ['bad_required', 'bad_type', 'deep', 'tuple'].map((name) => `[bolt] leaving out tool ${name}: its input schema is not valid JSON Schema 2020-12`),
    );
    warn.mockRestore();
  });

  it('leave out, with a warning, the tools past the size all of Bolt\'s tools may take together, which would fill every run\'s context', () => {
    const warn = vi.spyOn(console, 'warn').mockImplementation(() => {});
    // Each within the 16 KB schema cap; 64 of them would be about a megabyte.
    const schema = { type: 'object' as const, properties: { x: { type: 'string', description: 'x'.repeat(15_000) } } };
    const list = Array.from({ length: 64 }, (_, i) => ({ name: `t${String(i).padStart(2, '0')}`, inputSchema: schema, annotations: { readOnlyHint: true } }));
    const defs = boltToolDefinitions(list);
    const size = defs.reduce((n, d) => n + new TextEncoder().encode(d.tool.description! + JSON.stringify(d.tool.input_schema)).length, 0);
    expect(defs.map((d) => d.mcpName)).toEqual(['t00', 't01', 't02', 't03']);
    expect(size).toBeLessThanOrEqual(MAX_TOOL_DEFINITIONS_BYTES);
    expect(warn).toHaveBeenCalledTimes(60);
    expect(warn.mock.calls[0][0]).toBe(`[bolt] leaving out tool t04: the tools before it take up the ${MAX_TOOL_DEFINITIONS_BYTES} bytes Bolt's tools may have`);
    warn.mockRestore();
  });

  it('are read-only by default: readOnlyHint true only, and a tool with no hint counts as a write', () => {
    const list = [
      { name: 'list_projects', inputSchema: object, annotations: { readOnlyHint: true } },
      { name: 'create_project', inputSchema: object, annotations: { readOnlyHint: false, destructiveHint: false } },
      { name: 'publish_project', inputSchema: object, annotations: { title: 'Publish' } },
      { name: 'unannotated', inputSchema: object },
    ];
    expect(boltToolDefinitions(list).map((d) => d.mcpName)).toEqual(['list_projects']);
    expect(boltToolDefinitions(list, { writes: true }).map((d) => [d.mcpName, d.readOnly])).toEqual([
      ['create_project', false],
      ['list_projects', true],
      ['publish_project', false],
      ['unannotated', false],
    ]);
  });

  it('are run by the Bolt connector', () => {
    expect(connectorForTool('bolt_list_projects')?.type).toBe('bolt');
    expect(connectorForTool('run_sql')?.type).toBe('snowflake');
  });
});

describe('tools/list', () => {
  it('reads every page, but stops after MAX_LIST_PAGES when Bolt keeps answering with a cursor', async () => {
    const tool = (name: string) => ({ name, inputSchema: object });
    const paged = { listTools: vi.fn(async (params?: { cursor?: string }) => (params?.cursor ? { tools: [tool('b')] } : { tools: [tool('a')], nextCursor: 'p2' })) };
    expect((await allTools(paged as never, {})).map((t) => t.name)).toEqual(['a', 'b']);

    const warn = vi.spyOn(console, 'warn').mockImplementation(() => {});
    const endless = { listTools: vi.fn(async () => ({ tools: [tool('again')], nextCursor: 'same' })) };
    expect(await allTools(endless as never, {})).toHaveLength(MAX_LIST_PAGES);
    expect(endless.listTools).toHaveBeenCalledTimes(MAX_LIST_PAGES);
    expect(warn).toHaveBeenCalledOnce();
    warn.mockRestore();
  });
});

describe("Bolt's MCP server over the wire", () => {
  const connected = (): BoltOAuthState => ({ tokens: { access_token: 'a1', token_type: 'Bearer' }, redirectUri: LOCAL, clients: { [LOCAL]: { client_id: 'c' } } });

  /** Bolt behind the global fetch, answering JSON-RPC by hand, so requests go through the real boltFetch. */
  function stubBolt(tools: McpTool[]) {
    vi.stubGlobal('fetch', async (input: RequestInfo | URL, init?: RequestInit) => {
      expect(String(input)).toBe(BOLT_MCP_URL);
      if (init?.method !== 'POST') return new Response(null, { status: 405 });
      const message = JSON.parse(String(init.body)) as { id?: number; method: string; params?: { protocolVersion?: string } };
      if (message.id === undefined) return new Response(null, { status: 202 });
      const result =
        message.method === 'initialize'
          ? { protocolVersion: message.params?.protocolVersion, capabilities: { tools: {} }, serverInfo: { name: 'bolt', version: '1.0.0' } }
          : message.method === 'tools/call'
            ? { content: [{ type: 'text', text: 'done' }] }
            : { tools };
      return Response.json({ jsonrpc: '2.0', id: message.id, result });
    });
  }

  it('tells onCall the tool a call is about to reach, and nothing for a write tool the run may not call', async () => {
    stubBolt([
      { name: 'list_projects', inputSchema: object, annotations: { readOnlyHint: true } },
      { name: 'create_project', inputSchema: object },
    ]);
    const onCall = vi.fn();
    try {
      expect(await callBoltTool(memoryStore(connected()), 'bolt_list_projects', {}, { onCall })).toEqual({ ok: true, data: 'done' });
      await expect(callBoltTool(memoryStore(connected()), 'bolt_create_project', {}, { onCall })).rejects.toThrow('Bolt has no tool bolt_create_project for this run');
      expect(await callBoltTool(memoryStore(connected()), 'bolt_create_project', {}, { onCall, writes: true })).toEqual({ ok: true, data: 'done' });
      expect(onCall.mock.calls.map(([t]) => [t.mcpName, t.readOnly])).toEqual([
        ['list_projects', true],
        ['create_project', false],
      ]);
    } finally {
      vi.unstubAllGlobals();
    }
  });

  it('lists the tools, and a run gets every one but the tool whose nested schema is invalid', async () => {
    const warn = vi.spyOn(console, 'warn').mockImplementation(() => {});
    stubBolt([
      { name: 'list_projects', inputSchema: object, annotations: { readOnlyHint: true } },
      { name: 'get_project', inputSchema: { type: 'object', properties: { id: { type: 'bogus' } } }, annotations: { readOnlyHint: true } },
    ]);
    try {
      expect(boltToolDefinitions(await listBoltTools(memoryStore(connected()))).map((d) => d.tool.name)).toEqual(['bolt_list_projects']);
      expect(warn).toHaveBeenCalledWith('[bolt] leaving out tool get_project: its input schema is not valid JSON Schema 2020-12');
    } finally {
      vi.unstubAllGlobals();
      warn.mockRestore();
    }
  });

  it('refuses a response body past MAX_RESPONSE_BYTES rather than reading it all into memory', async () => {
    stubBolt([{ name: 'big', description: 'x'.repeat(MAX_RESPONSE_BYTES), inputSchema: object }]);
    try {
      await expect(listBoltTools(memoryStore(connected()))).rejects.toThrow(`The body is over ${MAX_RESPONSE_BYTES} bytes`);
    } finally {
      vi.unstubAllGlobals();
    }
  });

  it('caps the body of every request boltFetch sends, OAuth ones too', async () => {
    vi.stubGlobal('fetch', async () => new Response('x'.repeat(MAX_RESPONSE_BYTES + 1), { headers: { 'content-type': 'application/json' } }));
    try {
      await expect((await boltFetch('https://stackblitz.com/oauth/token', { method: 'POST' })).text()).rejects.toThrow(`The body is over ${MAX_RESPONSE_BYTES} bytes`);
    } finally {
      vi.unstubAllGlobals();
    }
  });
});

describe('Bolt tool results', () => {
  const text = (t: string) => ({ type: 'text', text: t });

  it('are the structured content when there is some, else the text, with other content named', () => {
    expect(boltToolResult({ content: [text('{"id":1}')], structuredContent: { id: 1 } })).toEqual({ ok: true, data: { id: 1 } });
    expect(boltToolResult({ content: [text('one'), { type: 'image', data: 'AAAA', mimeType: 'image/png' }] })).toEqual({ ok: true, data: 'one\n[image image/png omitted]' });
    expect(boltToolResult({ content: [text('no such project')], isError: true })).toEqual({ ok: false, data: 'no such project' });
  });

  it('are cut to MAX_RESULT_CHARS, failed calls too, and structured content past it falls back to its text, cut', () => {
    const huge = 'x'.repeat(MAX_RESULT_CHARS * 3);
    for (const isError of [false, true]) {
      const { ok, data } = boltToolResult({ content: [text(huge)], isError });
      expect(ok).toBe(!isError);
      expect(data).toMatch(new RegExp(`^x{${MAX_RESULT_CHARS}}\\n\\n\\[TRUNCATED: Bolt's result was ${huge.length} characters`));
      expect((data as string).length).toBeLessThan(MAX_RESULT_CHARS + 200);
    }
    const structured = boltToolResult({ content: [text(JSON.stringify({ file: huge }))], structuredContent: { file: huge } });
    expect(typeof structured.data).toBe('string');
    expect((structured.data as string).startsWith('{"file":"xxx')).toBe(true);
    expect((structured.data as string).length).toBeLessThan(MAX_RESULT_CHARS + 200);
    // Structured content alone, past the cap: its JSON, cut.
    expect((boltToolResult({ content: [], structuredContent: { file: huge } }).data as string).length).toBeLessThan(MAX_RESULT_CHARS + 200);
  });
});

describe('Bolt connection storage', () => {
  it('is one secret per org', () => {
    expect(boltSecretName('org-1')).not.toBe(boltSecretName('org-2'));
  });

  it('counts as connected only with tokens, the redirect URI they were issued under, and its client', () => {
    expect(isBoltConnected({ tokens: { access_token: 't', token_type: 'Bearer' } })).toBe(false);
    expect(isBoltConnected({ tokens: { access_token: 't', token_type: 'Bearer' }, redirectUri: LOCAL, clients: { [LOCAL]: { client_id: 'c' } } })).toBe(true);
  });

  it('reaches only bolt.new and stackblitz.com over https', async () => {
    await expect(boltFetch('https://evil.example/oauth/token')).rejects.toThrow(/Refusing/);
    await expect(boltFetch('http://bolt.new/mcp')).rejects.toThrow(/Refusing/);
  });

  it('never follows a redirect, which would take a token request past the host check', async () => {
    const send = vi.fn(async () => new Response('{}'));
    vi.stubGlobal('fetch', send);
    try {
      await boltFetch('https://stackblitz.com/oauth/token', { method: 'POST', body: 'grant_type=refresh_token&refresh_token=r', redirect: 'follow' });
      expect(send).toHaveBeenCalledWith('https://stackblitz.com/oauth/token', expect.objectContaining({ method: 'POST', redirect: 'error' }));
    } finally {
      vi.unstubAllGlobals();
    }
  });

  it("keeps each admin's pending authorization apart, and drops expired ones", () => {
    const now = Date.parse('2026-11-30T12:00:00Z');
    const old = { state: 'old', redirectUri: LOCAL, startedAt: '2026-11-30T11:00:00Z' };
    const s = withPending({ pending: { 'c@x.com': old, 'a@x.com': { state: 'a', redirectUri: LOCAL, startedAt: '2026-11-30T11:59:00Z' } } }, 'b@x.com', { state: 'b', redirectUri: PROD, startedAt: '2026-11-30T12:00:00Z' }, now);
    expect(Object.keys(s.pending ?? {}).sort()).toEqual(['a@x.com', 'b@x.com']);
    expect(withPending(s, 'a@x.com', undefined, now).pending).toEqual({ 'b@x.com': { state: 'b', redirectUri: PROD, startedAt: '2026-11-30T12:00:00Z' } });
  });
});

describe('an admin erased from the connection (account deletion)', () => {
  const ann = 'ann@x.com';
  const pseudonym = 'deleted-user:p-1';
  const tokens = { access_token: 'a', token_type: 'Bearer', refresh_token: 'r' };
  const theirs = () => true;
  const connection = (): BoltOAuthState => ({
    tokens,
    redirectUri: LOCAL,
    clients: { [LOCAL]: { client_id: 'local' } },
    connectedBy: 'Ann@X.com',
    connectedAt: '2026-11-30T12:00:00.000Z',
    pending: {
      [ann]: { state: 's-ann', redirectUri: PROD, startedAt: '2026-11-30T12:05:00.000Z' },
      'bob@x.com': { state: 's-bob', redirectUri: LOCAL, startedAt: '2026-11-30T12:06:00.000Z' },
    },
  });

  it('names them by the pseudonym as who connected it, in any case, and drops their authorizations in progress; the connection stays', () => {
    const next = withoutBoltAdmin(connection(), ann, pseudonym, theirs);
    expect(next).toEqual({ ...connection(), connectedBy: pseudonym, pending: { 'bob@x.com': connection().pending!['bob@x.com'] } });
    expect(JSON.stringify(next).toLowerCase()).not.toContain(ann);
    expect(isBoltConnected(next)).toBe(true);
    expect(withoutBoltAdmin({ pending: { [ann]: connection().pending![ann] } }, ann, pseudonym, theirs)).toEqual({ pending: undefined });
  });

  it("leaves a connection that doesn't name them as it is, and what a new account of the email did", () => {
    const other = { ...connection(), connectedBy: 'jo' + ann, pending: undefined };
    expect(withoutBoltAdmin(other, ann, pseudonym, theirs)).toBe(other);
    const signedUpAgain = Date.parse('2026-11-30T12:03:00.000Z');
    const theirsBefore = (at: string | undefined) => at === undefined || Date.parse(at) < signedUpAgain;
    // Connected before the new account took the email; this authorization started after.
    expect(withoutBoltAdmin(connection(), ann, pseudonym, theirsBefore)).toMatchObject({ connectedBy: pseudonym, pending: { [ann]: { state: 's-ann' } } });
  });

  it('writes through the store only when the connection names them, applied to the latest state', async () => {
    const untouched = memoryStore({ connectedBy: 'bob@x.com' });
    const update = vi.spyOn(untouched, 'update');
    expect(await forgetBoltAdmin(untouched, ann, pseudonym, theirs)).toBe(false);
    expect(update).not.toHaveBeenCalled();

    const store = memoryStore(connection());
    // A run refreshes the tokens between the read and the write: the write keeps them.
    const refreshed = { ...tokens, access_token: 'a2', refresh_token: 'r2' };
    const load = store.load;
    store.load = async () => {
      const seen = await load();
      await store.update((s) => ({ ...s, tokens: refreshed }));
      return seen;
    };
    expect(await forgetBoltAdmin(store, ann, pseudonym, theirs)).toBe(true);
    expect(store.value()).toMatchObject({ tokens: refreshed, connectedBy: pseudonym, pending: { 'bob@x.com': { state: 's-bob' } } });
    expect(store.value().pending).not.toHaveProperty(ann);
  });
});

describe('BoltOAuthProvider', () => {
  it('registers a client per redirect URI, and uses the one the tokens were issued under in runs', async () => {
    const store = memoryStore();
    const connect = new BoltOAuthProvider(store, {}, { redirectUri: LOCAL, actor: 'a@x.com' });
    expect(await connect.clientInformation()).toBeUndefined();
    await connect.saveClientInformation({ client_id: 'local-client' });
    await connect.saveTokens({ access_token: 't', token_type: 'Bearer', refresh_token: 'r' });
    expect(store.value()).toMatchObject({ clients: { [LOCAL]: { client_id: 'local-client' } }, redirectUri: LOCAL });

    expect(await new BoltOAuthProvider(store, store.value(), { redirectUri: PROD, actor: 'a@x.com' }).clientInformation()).toBeUndefined();

    const run = new BoltOAuthProvider(store, store.value());
    expect(run.redirectUrl).toBe(LOCAL);
    expect(await run.clientInformation()).toEqual({ client_id: 'local-client' });
    expect(await run.tokens()).toMatchObject({ access_token: 't' });
  });

  it('hides the stored tokens while connecting, and a failed exchange keeps them', async () => {
    const state: BoltOAuthState = { tokens: { access_token: 'old', token_type: 'Bearer' }, redirectUri: LOCAL, clients: { [LOCAL]: { client_id: 'c' } } };
    const store = memoryStore(state);
    const provider = new BoltOAuthProvider(store, state, { redirectUri: LOCAL, actor: 'a@x.com' });
    expect(await provider.tokens()).toBeUndefined();
    await provider.invalidateCredentials('tokens');
    expect(store.value().tokens?.access_token).toBe('old');
    await provider.invalidateCredentials('client');
    expect(store.value().clients).toEqual({});
    expect(store.value().tokens?.access_token).toBe('old');
  });

  it('never starts an authorization or registers a client from a run', async () => {
    const run = new BoltOAuthProvider(memoryStore(), { redirectUri: LOCAL });
    await expect(run.state()).rejects.toThrow(BoltNotConnectedError);
    await expect(run.saveClientInformation({ client_id: 'x' })).rejects.toThrow(BoltNotConnectedError);
    expect(() => run.redirectToAuthorization(new URL('https://bolt.new/oauth/authorize'))).toThrow(BoltNotConnectedError);
    await expect(run.invalidateCredentials('all')).rejects.toThrow(BoltNotConnectedError);
  });

  it('drops tokens after a failed refresh only when no other run has refreshed them since', async () => {
    const client = { [LOCAL]: { client_id: 'c' } };
    const store = memoryStore({ tokens: { access_token: 'a1', token_type: 'Bearer', refresh_token: 'r1' }, redirectUri: LOCAL, clients: client });
    const loser = new BoltOAuthProvider(store, store.value());
    await loser.tokens();
    // Another run refreshed first: no throw, so the SDK retries with the winner's tokens.
    await store.update((s) => ({ ...s, tokens: { access_token: 'a2', token_type: 'Bearer', refresh_token: 'r2' } }));
    await expect(loser.invalidateCredentials('tokens')).resolves.toBeUndefined();
    expect(store.value().tokens?.refresh_token).toBe('r2');
    expect(await loser.tokens()).toMatchObject({ access_token: 'a2' });

    const expired = new BoltOAuthProvider(store, store.value());
    await expired.tokens();
    await expect(expired.invalidateCredentials('tokens')).rejects.toThrow(BoltNotConnectedError);
    expect(store.value().tokens).toBeUndefined();
  });

  it("a run's refresh never writes over a reconnect or disconnect that landed meanwhile", async () => {
    const client = { [LOCAL]: { client_id: 'c' } };
    const store = memoryStore({ tokens: { access_token: 'a1', token_type: 'Bearer', refresh_token: 'r1' }, redirectUri: LOCAL, clients: client });
    const run = new BoltOAuthProvider(store, store.value());
    await run.tokens();
    await store.update((s) => ({ ...s, tokens: { access_token: 'admin', token_type: 'Bearer', refresh_token: 'rA' } }));
    await run.saveTokens({ access_token: 'a2', token_type: 'Bearer', refresh_token: 'r2' });
    expect(store.value().tokens?.access_token).toBe('admin');

    const fresh = new BoltOAuthProvider(store, store.value());
    await fresh.tokens();
    await fresh.saveTokens({ access_token: 'a3', token_type: 'Bearer', refresh_token: 'r3' });
    expect(store.value().tokens?.access_token).toBe('a3');
  });

  it('reads a run with no client as not connected, and a refresh that failed without an OAuth error as transient', async () => {
    const store = memoryStore({ tokens: { access_token: 'a', token_type: 'Bearer', refresh_token: 'r' }, redirectUri: LOCAL });
    const run = new BoltOAuthProvider(store, store.value());
    await expect(run.clientInformation()).rejects.toThrow(BoltNotConnectedError);
    await run.tokens();
    await expect(run.state()).rejects.toThrow(BoltUnavailableError);
  });

  it("stores the state and code verifier of an admin's authorization; two admins connecting at once both keep theirs", async () => {
    const store = memoryStore();
    const a = new BoltOAuthProvider(store, {}, { redirectUri: LOCAL, actor: 'a@x.com' });
    const b = new BoltOAuthProvider(store, {}, { redirectUri: LOCAL, actor: 'b@x.com' });
    const stateA = await a.state();
    await b.state();
    await a.saveCodeVerifier('va');
    await b.saveCodeVerifier('vb');
    expect(store.value().pending?.['a@x.com']).toMatchObject({ state: stateA, redirectUri: LOCAL, codeVerifier: 'va' });
    expect(await a.codeVerifier()).toBe('va');
    expect(await b.codeVerifier()).toBe('vb');
  });
});

describe('completeBoltAuthorization', () => {
  const startedAt = '2026-11-30T12:00:00.000Z';
  const now = Date.parse(startedAt) + 60_000;
  const pendingStore = () => memoryStore({ pending: { 'a@x.com': { state: 's1', redirectUri: LOCAL, codeVerifier: 'v', startedAt } } });

  it('refuses a callback with another state, or for another admin', async () => {
    await expect(completeBoltAuthorization(pendingStore(), 'a@x.com', { code: 'c', state: 'forged' }, now)).rejects.toThrow(/not started here/);
    await expect(completeBoltAuthorization(pendingStore(), 'b@x.com', { code: 'c', state: 's1' }, now)).rejects.toThrow(/not started here/);
    await expect(completeBoltAuthorization(memoryStore(), 'a@x.com', { code: 'c', state: 's1' }, now)).rejects.toThrow(/not started here/);
  });

  it('refuses an authorization stored without its redirect URI (started before it was kept)', async () => {
    const legacy = memoryStore({ pending: { 'a@x.com': { state: 's1', codeVerifier: 'v', startedAt } as never } });
    await expect(completeBoltAuthorization(legacy, 'a@x.com', { code: 'c', state: 's1' }, now)).rejects.toThrow(/not started here/);
  });

  it('refuses a stale authorization, and one from another issuer', async () => {
    await expect(completeBoltAuthorization(pendingStore(), 'a@x.com', { code: 'c', state: 's1' }, now + 3_600_000)).rejects.toThrow(/too long/);
    await expect(completeBoltAuthorization(pendingStore(), 'a@x.com', { code: 'c', state: 's1', iss: 'https://evil.example' }, now)).rejects.toThrow(/unexpected issuer/);
  });

  it("keeps the client another admin's authorization on another host still needs, and drops the rest", async () => {
    const issued: string[] = [];
    vi.stubGlobal('fetch', async (input: RequestInfo | URL, init?: RequestInit) => {
      const url = new URL(input instanceof Request ? input.url : String(input));
      if (url.pathname.startsWith('/.well-known/oauth-protected-resource')) return Response.json({ resource: BOLT_MCP_URL, authorization_servers: ['https://bolt.new'] });
      if (url.pathname.startsWith('/.well-known/oauth-authorization-server')) {
        return Response.json({
          issuer: 'https://bolt.new',
          authorization_endpoint: 'https://bolt.new/oauth/authorize',
          token_endpoint: 'https://bolt.new/oauth/token',
          response_types_supported: ['code'],
          code_challenge_methods_supported: ['S256'],
          token_endpoint_auth_methods_supported: ['none'],
        });
      }
      if (url.pathname === '/oauth/token') {
        const body = new URLSearchParams(String(init?.body));
        issued.push(`${body.get('client_id')} ${body.get('redirect_uri')}`);
        return Response.json({ access_token: `a-${body.get('code')}`, token_type: 'Bearer', refresh_token: `r-${body.get('code')}` });
      }
      return new Response('not found', { status: 404 });
    });
    try {
      const preview = 'https://querynew-pr-1.example.dev/api/admin/connectors/bolt/oauth/callback';
      const store = memoryStore({
        clients: { [LOCAL]: { client_id: 'local' }, [PROD]: { client_id: 'prod' }, [preview]: { client_id: 'preview' } },
        pending: {
          'a@x.com': { state: 'sa', redirectUri: LOCAL, codeVerifier: 'va', startedAt },
          'b@x.com': { state: 'sb', redirectUri: PROD, codeVerifier: 'vb', startedAt },
        },
      });
      await completeBoltAuthorization(store, 'a@x.com', { code: 'ca', state: 'sa' }, now);
      expect(store.value()).toMatchObject({ tokens: { access_token: 'a-ca' }, redirectUri: LOCAL, connectedBy: 'a@x.com' });
      expect(Object.keys(store.value().clients ?? {}).sort()).toEqual([PROD, LOCAL].sort());

      await completeBoltAuthorization(store, 'b@x.com', { code: 'cb', state: 'sb' }, now);
      expect(issued).toEqual([`local ${LOCAL}`, `prod ${PROD}`]);
      expect(store.value()).toMatchObject({ tokens: { access_token: 'a-cb' }, redirectUri: PROD, connectedBy: 'b@x.com', clients: { [PROD]: { client_id: 'prod' } } });
      expect(Object.keys(store.value().clients ?? {})).toEqual([PROD]);
      expect(store.value().pending).toBeUndefined();
    } finally {
      vi.unstubAllGlobals();
    }
  });
});

/**
 * Bolt as the SDK sees it, for auth()'s refresh: discovery, and a token
 * endpoint that rotates refresh tokens and, on a spent one, refuses it and
 * revokes what it was rotated into (reuse detection), as rotating servers do.
 */
function fakeBolt() {
  const refreshes: string[] = [];
  const revoked = new Set<string>();
  const live = new Map<string, number>([['r1', 1]]);
  const json = (body: unknown, status = 200) => new Response(JSON.stringify(body), { status, headers: { 'content-type': 'application/json' } });
  const fetchFn: typeof fetch = async (input, init) => {
    const url = new URL(input instanceof Request ? input.url : String(input));
    if (url.pathname.startsWith('/.well-known/oauth-protected-resource')) return json({ resource: BOLT_MCP_URL, authorization_servers: ['https://bolt.new'] });
    if (url.pathname.startsWith('/.well-known/oauth-authorization-server')) {
      return json({
        issuer: 'https://bolt.new',
        authorization_endpoint: 'https://bolt.new/oauth/authorize',
        token_endpoint: 'https://bolt.new/oauth/token',
        response_types_supported: ['code'],
        code_challenge_methods_supported: ['S256'],
        token_endpoint_auth_methods_supported: ['none'],
      });
    }
    if (url.pathname === '/oauth/token') {
      const token = new URLSearchParams(String(init?.body)).get('refresh_token') ?? '';
      refreshes.push(token);
      // A slow token endpoint, so the runs really overlap.
      await new Promise((resolve) => setTimeout(resolve, 20));
      const n = live.get(token);
      if (n === undefined || revoked.has(token)) {
        for (const t of live.keys()) revoked.add(t);
        return json({ error: 'invalid_grant', error_description: 'refresh token reused' }, 400);
      }
      live.delete(token);
      live.set(`r${n + 1}`, n + 1);
      return json({ access_token: `a${n + 1}`, token_type: 'Bearer', expires_in: 3600, refresh_token: `r${n + 1}` });
    }
    return new Response('not found', { status: 404 });
  };
  return { fetchFn, refreshes, revoked };
}

const expiredConnection = (): BoltOAuthState => ({ tokens: { access_token: 'a1', token_type: 'Bearer', refresh_token: 'r1' }, redirectUri: LOCAL, clients: { [LOCAL]: { client_id: 'c' } } });

/** Another replica's view of the same stored row: same state, its own process (no shared single-flight). */
function replicaOf(store: BoltStateStore, key: string): BoltStateStore {
  return { ...store, key };
}

describe('refreshing a run connection', () => {
  it('refreshes once when six runs of one replica find the access token expired at once, with Bolt rotating refresh tokens', async () => {
    vi.spyOn(console, 'warn').mockImplementation(() => {});
    const bolt = fakeBolt();
    const store = memoryStore(expiredConnection());
    const results = await Promise.all(
      Array.from({ length: 6 }, () => auth(new BoltOAuthProvider(store, store.value()), { serverUrl: BOLT_MCP_URL, fetchFn: boltRunFetch(store, bolt.fetchFn) })),
    );
    expect(results).toEqual(Array(6).fill('AUTHORIZED'));
    expect(bolt.refreshes).toEqual(['r1']);
    expect(bolt.revoked.size).toBe(0);
    expect(store.value().tokens).toMatchObject({ access_token: 'a2', refresh_token: 'r2' });
    expect(store.value().refreshLease).toBeUndefined();
    vi.mocked(console.warn).mockRestore();
  });

  it('refreshes once across replicas: the one that takes the lease asks Bolt, the others get its tokens from the store', async () => {
    vi.spyOn(console, 'warn').mockImplementation(() => {});
    const bolt = fakeBolt();
    const store = memoryStore(expiredConnection());
    const results = await Promise.all(
      ['a', 'b', 'c'].map((replica) => {
        const view = replicaOf(store, `replica-${replica}`);
        return auth(new BoltOAuthProvider(view, store.value()), { serverUrl: BOLT_MCP_URL, fetchFn: boltRunFetch(view, bolt.fetchFn) });
      }),
    );
    expect(results).toEqual(['AUTHORIZED', 'AUTHORIZED', 'AUTHORIZED']);
    expect(bolt.refreshes).toEqual(['r1']);
    expect(store.value().tokens).toMatchObject({ access_token: 'a2', refresh_token: 'r2' });
    vi.mocked(console.warn).mockRestore();
  });

  it('never spends a refresh token the store has moved past, or one whose connection was dropped', async () => {
    const send = vi.fn(async () => ({ status: 200, headers: [] as [string, string][], body: '{}' }));
    const moved = memoryStore({ ...expiredConnection(), tokens: { access_token: 'a2', token_type: 'Bearer', refresh_token: 'r2', issuer: 'https://bolt.new' } });
    expect(JSON.parse((await coordinatedRefresh(moved, 'r1', send)).body)).toEqual({ access_token: 'a2', token_type: 'Bearer', refresh_token: 'r2' });
    const dropped = await coordinatedRefresh(memoryStore({ redirectUri: LOCAL }), 'r1', send);
    expect([dropped.status, JSON.parse(dropped.body).error]).toEqual([400, 'invalid_grant']);
    expect(send).not.toHaveBeenCalled();
  });

  it("answers as a transient failure when another replica's lease outlasts the wait, and releases its own lease after a failed refresh", async () => {
    const until = new Date(Date.now() + 60_000).toISOString();
    const held = memoryStore({ ...expiredConnection(), refreshLease: { id: 'other', until } });
    const send = vi.fn(async () => ({ status: 200, headers: [] as [string, string][], body: '{}' }));
    expect((await coordinatedRefresh(held, 'r1', send, { pollMs: 5, waitMs: 20 })).status).toBe(503);
    expect(send).not.toHaveBeenCalled();

    const free = memoryStore(expiredConnection());
    const refused = await coordinatedRefresh(free, 'r1', async () => ({ status: 400, headers: [], body: '{"error":"invalid_grant"}' }));
    expect(refused.status).toBe(400);
    expect(free.value().refreshLease).toBeUndefined();
  });

  it('gives up on a token request before its lease lapses: the run fails as temporary, the connection stays, the lease is freed', async () => {
    vi.spyOn(console, 'warn').mockImplementation(() => {});
    const bolt = fakeBolt();
    const store = memoryStore(expiredConnection());
    const timeouts: number[] = [];
    const timeout = AbortSignal.timeout.bind(AbortSignal);
    // Asked for REFRESH_SEND_TIMEOUT_MS, given 20 ms: the test needn't wait 12 s.
    vi.spyOn(AbortSignal, 'timeout').mockImplementation((ms) => {
      timeouts.push(ms);
      return timeout(20);
    });
    let leaseLeft = 0;
    const hanging: typeof fetch = async (input, init) => {
      if (!String(input instanceof Request ? input.url : input).endsWith('/oauth/token')) return bolt.fetchFn(input, init);
      leaseLeft = Date.parse(store.value().refreshLease!.until) - Date.now();
      return new Promise((_, reject) => init!.signal!.addEventListener('abort', () => reject(init!.signal!.reason)));
    };
    await expect(auth(new BoltOAuthProvider(store, store.value()), { serverUrl: BOLT_MCP_URL, fetchFn: boltRunFetch(store, hanging) })).rejects.toThrow(BoltUnavailableError);
    expect(timeouts).toEqual([REFRESH_SEND_TIMEOUT_MS]);
    expect(leaseLeft).toBeGreaterThan(REFRESH_SEND_TIMEOUT_MS);
    expect(store.value().tokens?.refresh_token).toBe('r1');
    expect(store.value().refreshLease).toBeUndefined();
    vi.mocked(AbortSignal.timeout).mockRestore();
    vi.mocked(console.warn).mockRestore();
  });

  it("still sends a token request's own signal along with the timeout", async () => {
    const caller = new AbortController();
    caller.abort();
    let aborted: boolean | undefined;
    const base: typeof fetch = async (_input, init) => {
      aborted = init?.signal?.aborted;
      return new Response('{"access_token":"a2","token_type":"Bearer"}', { status: 200 });
    };
    const body = new URLSearchParams({ grant_type: 'refresh_token', refresh_token: 'r1' });
    await boltRunFetch(memoryStore(expiredConnection()), base)('https://bolt.new/oauth/token', { method: 'POST', body, signal: caller.signal });
    expect(aborted).toBe(true);
  });

  it('takes over a lease that lapsed (a replica that died mid-refresh)', async () => {
    const lapsed = memoryStore({ ...expiredConnection(), refreshLease: { id: 'dead', until: new Date(Date.now() - 1).toISOString() } });
    const send = vi.fn(async () => ({ status: 200, headers: [] as [string, string][], body: '{"access_token":"a2","token_type":"Bearer"}' }));
    expect((await coordinatedRefresh(lapsed, 'r1', send)).status).toBe(200);
    expect(send).toHaveBeenCalledOnce();
    expect(lapsed.value().refreshLease?.id).not.toBe('dead');
  });
});
