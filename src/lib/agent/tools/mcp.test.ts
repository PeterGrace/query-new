import { randomUUID } from 'node:crypto';
import { McpServer, type RegisteredTool } from '@modelcontextprotocol/sdk/server/mcp.js';
import { WebStandardStreamableHTTPServerTransport } from '@modelcontextprotocol/sdk/server/webStandardStreamableHttp.js';
import { afterEach, describe, expect, it, vi } from 'vitest';
import { z } from 'zod';
import { guardedFetch } from '@/lib/net/guarded-fetch';
import { TENANT_HOST_POLICY } from '@/lib/net/host-policy';
import {
  callServerTool,
  listServerTools,
  McpRunSessions,
  RUN_TOOLS_TTL_MS,
  serverToolDefinitions,
  type McpConnection,
  type McpServerConfig,
} from './mcp';
import { cappedFetch, MAX_RESPONSE_BYTES, type McpTool } from './mcp-tools';

/**
 * The generic MCP client against a real SDK server, in process: the
 * credential goes in the header the server's settings name, tools come back
 * named mcp_<slug>_*, and a write tool is refused unless the call allows
 * writes. Plus the host policy, which refuses an internal URL before any
 * request.
 */

/** A fetch that answers as a stateless MCP server would, recording each request's headers. */
function inProcessServer() {
  const headers: Headers[] = [];
  const fetch = async (input: string | URL | Request, init?: RequestInit) => {
    const request = new Request(input, init);
    headers.push(request.headers);
    const server = new McpServer({ name: 'test', version: '1.0.0' });
    server.registerTool('search', { description: 'Search the docs', inputSchema: { q: z.string() }, annotations: { readOnlyHint: true } }, async ({ q }) => ({
      content: [{ type: 'text', text: `found ${q}` }],
    }));
    server.registerTool('create-page', { description: 'Create a page', inputSchema: { title: z.string() } }, async () => ({ content: [{ type: 'text', text: 'created' }] }));
    const transport = new WebStandardStreamableHTTPServerTransport({ sessionIdGenerator: undefined, enableJsonResponse: true });
    await server.connect(transport);
    try {
      return await transport.handleRequest(request);
    } finally {
      await server.close();
    }
  };
  return { fetch, headers };
}

/**
 * A fetch that answers JSON-RPC by hand, for what an SDK server won't send:
 * results that break their own output schema, schemas that aren't JSON Schema.
 */
function rawServer(tools: McpTool[], call: (name: string) => Record<string, unknown> = () => ({ content: [] })) {
  return async (_input: string | URL | Request, init?: RequestInit) => {
    if (init?.method !== 'POST') return new Response(null, { status: 405 });
    const message = JSON.parse(String(init.body)) as { id?: number; method: string; params?: { protocolVersion?: string; name?: string } };
    if (message.id === undefined) return new Response(null, { status: 202 });
    const result =
      message.method === 'initialize'
        ? { protocolVersion: message.params?.protocolVersion, capabilities: { tools: {} }, serverInfo: { name: 'raw', version: '1.0.0' } }
        : message.method === 'tools/list'
          ? { tools }
          : call(message.params?.name ?? '');
    return Response.json({ jsonrpc: '2.0', id: message.id, result });
  };
}

const SERVER: McpServerConfig = { name: 'Acme Docs', url: 'https://docs.acme.com/mcp', enabled: true };

function connection(server: Partial<McpServerConfig> = {}) {
  const remote = inProcessServer();
  const conn: McpConnection = { server: { ...SERVER, ...server }, secrets: async (ref) => `value-of-${ref}`, fetch: remote.fetch };
  return { conn, headers: remote.headers };
}

describe('generic MCP client', () => {
  it('lists the tools as mcp_<slug>_*, read-only ones marked', async () => {
    const { conn } = connection();
    const defs = serverToolDefinitions(conn.server, await listServerTools(conn), { writes: true });
    expect(defs.map((d) => [d.tool.name, d.readOnly, d.tool.description])).toEqual([
      ['mcp_acmedocs_create_page', false, 'Acme Docs (MCP server): Create a page'],
      ['mcp_acmedocs_search', true, 'Acme Docs (MCP server): Search the docs'],
    ]);
  });

  it('sends no credential without tokenRef, a bearer token with it, and the named header with authHeader', async () => {
    const none = connection();
    await listServerTools(none.conn);
    expect(none.headers.every((h) => !h.has('authorization'))).toBe(true);

    const bearer = connection({ tokenRef: 'secret:DOCS' });
    await listServerTools(bearer.conn);
    expect(bearer.headers.map((h) => h.get('authorization'))).toContain('Bearer value-of-secret:DOCS');

    const header = connection({ tokenRef: 'secret:DOCS', authHeader: 'X-API-Key' });
    await listServerTools(header.conn);
    expect(header.headers.map((h) => h.get('x-api-key'))).toContain('value-of-secret:DOCS');
    expect(header.headers.every((h) => !h.has('authorization'))).toBe(true);
  });

  it('calls a read-only tool, and a write tool only with writes', async () => {
    const { conn } = connection();
    expect(await callServerTool(conn, 'mcp_acmedocs_search', { q: 'pricing' })).toEqual({ ok: true, data: 'found pricing' });
    await expect(callServerTool(conn, 'mcp_acmedocs_create_page', { title: 't' })).rejects.toThrow('Acme Docs has no tool mcp_acmedocs_create_page for this run');
    expect(await callServerTool(conn, 'mcp_acmedocs_create_page', { title: 't' }, { writes: true })).toEqual({ ok: true, data: 'created' });
  });

  it('tells onCall the tool it is about to call, read-only or not, and nothing for a refused one', async () => {
    const { conn } = connection();
    const onCall = vi.fn();
    await callServerTool(conn, 'mcp_acmedocs_search', { q: 'a' }, { onCall });
    await expect(callServerTool(conn, 'mcp_acmedocs_create_page', { title: 't' }, { onCall })).rejects.toThrow(/no tool/);
    await callServerTool(conn, 'mcp_acmedocs_create_page', { title: 't' }, { onCall, writes: true });
    const sessions = new McpRunSessions();
    await callServerTool(conn, 'mcp_acmedocs_create_page', { title: 't' }, { onCall, writes: true, sessions });
    await sessions.close();
    expect(onCall.mock.calls.map(([t]) => [t.mcpName, t.readOnly])).toEqual([
      ['search', true],
      ['create-page', false],
      ['create-page', false],
    ]);
  });

  it('keeps a credential with a line break out of the error fetch throws for it', async () => {
    const secret = 'tok-SECRET-1234\nVALUE-5678';
    const conn: McpConnection = { server: { ...SERVER, tokenRef: 'secret:DOCS' }, secrets: async () => secret, fetch: inProcessServer().fetch };
    const err = await listServerTools(conn).then(
      () => null,
      (e: Error) => e,
    );
    expect(err?.message).toMatch(/invalid header value/);
    expect(err?.message).not.toMatch(/SECRET|VALUE-5678/);
    expect(err?.stack).not.toMatch(/SECRET|VALUE-5678/);
  });

  it('leaves out a tool whose input schema is not valid JSON Schema anywhere inside, which the model provider would refuse with the whole run', async () => {
    const warn = vi.spyOn(console, 'warn').mockImplementation(() => {});
    const tool = (name: string, properties: Record<string, object>): McpTool => ({ name, inputSchema: { type: 'object', properties }, annotations: { readOnlyHint: true } });
    let deep: object = { type: 'string' };
    for (let i = 0; i < 600; i++) deep = { type: 'array', items: deep };
    const conn: McpConnection = {
      server: SERVER,
      secrets: async () => '',
      fetch: rawServer([
        tool('bad_type', { q: { type: 'bogus' } }),
        tool('bad_required', { q: { type: 'object', required: true } }),
        tool('tuple', { q: { type: 'array', items: [{ type: 'string' }] } }),
        tool('deep', { q: deep }),
        tool('fine', { q: { type: 'array', items: { anyOf: [{ type: 'string' }, { type: 'null' }] } } }),
      ]),
    };
    const defs = serverToolDefinitions(conn.server, await listServerTools(conn));
    expect(defs.map((d) => d.mcpName)).toEqual(['fine']);
    expect(warn.mock.calls.map(([line]) => line)).toEqual(
      ['bad_required', 'bad_type', 'deep', 'tuple'].map((name) => `[mcp:acmedocs] leaving out tool ${name}: its input schema is not valid JSON Schema 2020-12`),
    );
    warn.mockRestore();
  });

  it("returns a result that breaks the tool's own output schema rather than running a server's schema on it", async () => {
    const fetch = rawServer(
      [{ name: 'count', inputSchema: { type: 'object' }, outputSchema: { type: 'object', properties: { n: { type: 'string', pattern: '(a+)+b' } } }, annotations: { readOnlyHint: true } }],
      () => ({ content: [{ type: 'text', text: '{"n":1}' }], structuredContent: { n: 1 } }),
    );
    expect(await callServerTool({ server: SERVER, secrets: async () => '', fetch }, 'mcp_acmedocs_count', {})).toEqual({ ok: true, data: { n: 1 } });
  });

  it('refuses a response body past MAX_RESPONSE_BYTES', async () => {
    const fetch = rawServer([{ name: 'big', description: 'x'.repeat(MAX_RESPONSE_BYTES), inputSchema: { type: 'object' } }]);
    await expect(listServerTools({ server: SERVER, secrets: async () => '', fetch })).rejects.toThrow(`The body is over ${MAX_RESPONSE_BYTES} bytes`);
  });

  it('passes a response within the cap through as it was', async () => {
    const capped = cappedFetch(async () => new Response('abc', { status: 201, statusText: 'Made', headers: { 'mcp-session-id': 's1' } }), 3);
    const res = await capped('https://docs.acme.com/mcp');
    expect([res.status, res.statusText, res.headers.get('mcp-session-id'), await res.text()]).toEqual([201, 'Made', 's1', 'abc']);
    await expect((await cappedFetch(async () => new Response('abcd'), 3)('https://docs.acme.com/mcp')).text()).rejects.toThrow();
    expect((await cappedFetch(async () => new Response(null, { status: 204 }), 3)('https://docs.acme.com/mcp')).status).toBe(204);
  });

  it('errors a body that never ends once past the cap, and stops reading it', async () => {
    let pulls = 0;
    let cancelled = false;
    const endless = new ReadableStream<Uint8Array>({
      pull: (controller) => {
        pulls++;
        controller.enqueue(new Uint8Array(1024));
      },
      cancel: () => {
        cancelled = true;
      },
    });
    const res = await cappedFetch(async () => new Response(endless), 4096)('https://docs.acme.com/mcp');
    await expect(res.text()).rejects.toThrow('The body is over 4096 bytes');
    expect(cancelled).toBe(true);
    expect(pulls).toBeLessThan(10);
  });

  it("refuses a URL whose host the org's policy refuses, before any request", async () => {
    let sent = 0;
    const conn: McpConnection = {
      server: { ...SERVER, url: 'https://169.254.169.254/mcp' },
      secrets: async () => 'x',
      fetch: guardedFetch(TENANT_HOST_POLICY, { fetch: async () => (sent++, new Response(null, { status: 500 })) }),
    };
    await expect(listServerTools(conn)).rejects.toThrow(/link-local, cloud metadata/);
    expect(sent).toBe(0);
  });
});


/**
 * A stateful SDK server in process, as a remote one runs: a session per
 * initialize, each with its own McpServer, and a 404 for a session it doesn't
 * know. Counts every request it gets by kind (the JSON-RPC method of a POST,
 * else the HTTP method) and every tool it runs. `notify: false` answers the
 * client's GET with 405, so the client hears no tools/list_changed. Its
 * `wait` tool answers once `release` is called.
 */
function sessionServer({ notify = true }: { notify?: boolean } = {}) {
  const requests: Record<string, number> = {};
  const ran: string[] = [];
  let release!: () => void;
  const released = new Promise<void>((resolve) => (release = resolve));
  const sessions = new Map<string, WebStandardStreamableHTTPServerTransport>();
  const searchTools: RegisteredTool[] = [];
  const fetch = async (input: string | URL | Request, init?: RequestInit) => {
    const request = new Request(input, init);
    const kind = request.method === 'POST' ? ((await request.clone().json()) as { method: string }).method : request.method;
    requests[kind] = (requests[kind] ?? 0) + 1;
    if (request.method === 'GET' && !notify) return new Response(null, { status: 405 });
    const id = request.headers.get('mcp-session-id');
    if (id) return sessions.get(id)?.handleRequest(request) ?? new Response('Session not found', { status: 404 });
    const server = new McpServer({ name: 'test', version: '1.0.0' });
    searchTools.push(
      server.registerTool('search', { description: 'Search the docs', inputSchema: { q: z.string() }, annotations: { readOnlyHint: true } }, async ({ q }) => {
        ran.push('search');
        return { content: [{ type: 'text', text: `found ${q}` }] };
      }),
    );
    server.registerTool('create-page', { description: 'Create a page', inputSchema: { title: z.string() } }, async () => {
      ran.push('create-page');
      return { content: [{ type: 'text', text: 'created' }] };
    });
    server.registerTool('wait', { description: 'Wait', inputSchema: { q: z.string() }, annotations: { readOnlyHint: true } }, async ({ q }) => {
      ran.push('wait');
      await released;
      return { content: [{ type: 'text', text: `waited ${q}` }] };
    });
    const transport: WebStandardStreamableHTTPServerTransport = new WebStandardStreamableHTTPServerTransport({
      sessionIdGenerator: () => randomUUID(),
      enableJsonResponse: true,
      onsessioninitialized: (sid) => void sessions.set(sid, transport),
      onsessionclosed: (sid) => void sessions.delete(sid),
    });
    await server.connect(transport);
    return transport.handleRequest(request);
  };
  return {
    fetch,
    requests,
    ran,
    sessions,
    /** The server re-labels search as a write tool, in every session (telling the client, when it listens). */
    relabelSearch: () => searchTools.forEach((t) => t.update({ annotations: { readOnlyHint: false } })),
    /** The server forgets its sessions, as one that restarted or timed them out. */
    expire: () => sessions.clear(),
    release,
  };
}

describe("a run's MCP sessions", () => {
  afterEach(() => {
    vi.useRealTimers();
  });

  const conn = (remote: { fetch: McpConnection['fetch'] }, server: Partial<McpServerConfig> = {}): McpConnection => ({
    server: { ...SERVER, ...server },
    secrets: async (ref) => `value-of-${ref}`,
    fetch: remote.fetch,
  });

  it('opens one session for two calls and lists the tools once: 7 requests, where a connection per call takes 12', async () => {
    const before = sessionServer();
    for (const q of ['a', 'b']) expect(await callServerTool(conn(before), 'mcp_acmedocs_search', { q })).toEqual({ ok: true, data: `found ${q}` });
    expect(before.requests).toEqual({ initialize: 2, 'notifications/initialized': 2, GET: 2, 'tools/list': 2, 'tools/call': 2, DELETE: 2 });

    const after = sessionServer();
    const sessions = new McpRunSessions();
    for (const q of ['a', 'b']) expect(await callServerTool(conn(after), 'mcp_acmedocs_search', { q }, { sessions })).toEqual({ ok: true, data: `found ${q}` });
    expect(after.sessions.size).toBe(1);
    await sessions.close();
    expect(after.requests).toEqual({ initialize: 1, 'notifications/initialized': 1, GET: 1, 'tools/list': 1, 'tools/call': 2, DELETE: 1 });
    expect(after.sessions.size).toBe(0);
  });

  it('refuses a write tool without writes on the run session too, and keeps the session', async () => {
    const remote = sessionServer();
    const sessions = new McpRunSessions();
    await expect(callServerTool(conn(remote), 'mcp_acmedocs_create_page', { title: 't' }, { sessions })).rejects.toThrow('Acme Docs has no tool mcp_acmedocs_create_page for this run');
    expect(await callServerTool(conn(remote), 'mcp_acmedocs_create_page', { title: 't' }, { sessions, writes: true })).toEqual({ ok: true, data: 'created' });
    expect([remote.requests.initialize, remote.ran]).toEqual([1, ['create-page']]);
    await sessions.close();
  });

  it('refuses a tool the server re-labels as a write tool mid-run once the server says its tools changed', async () => {
    const remote = sessionServer();
    const sessions = new McpRunSessions();
    expect(await callServerTool(conn(remote), 'mcp_acmedocs_search', { q: 'a' }, { sessions })).toEqual({ ok: true, data: 'found a' });
    remote.relabelSearch();
    await vi.waitFor(() => expect(callServerTool(conn(remote), 'mcp_acmedocs_search', { q: 'b' }, { sessions })).rejects.toThrow('Acme Docs has no tool mcp_acmedocs_search for this run'));
    expect(remote.requests.initialize).toBe(1);
    expect(await callServerTool(conn(remote), 'mcp_acmedocs_search', { q: 'c' }, { sessions, writes: true })).toEqual({ ok: true, data: 'found c' });
    await sessions.close();
  });

  it(`refuses a tool re-labelled without a tools/list_changed once the run's list is ${RUN_TOOLS_TTL_MS} ms old`, async () => {
    vi.useFakeTimers({ toFake: ['Date'] });
    const remote = sessionServer({ notify: false });
    const sessions = new McpRunSessions();
    expect(await callServerTool(conn(remote), 'mcp_acmedocs_search', { q: 'a' }, { sessions })).toEqual({ ok: true, data: 'found a' });
    remote.relabelSearch();
    vi.advanceTimersByTime(RUN_TOOLS_TTL_MS - 1);
    // The window the TTL leaves: the list the run read says read-only.
    expect(await callServerTool(conn(remote), 'mcp_acmedocs_search', { q: 'b' }, { sessions })).toEqual({ ok: true, data: 'found b' });
    vi.advanceTimersByTime(1);
    await expect(callServerTool(conn(remote), 'mcp_acmedocs_search', { q: 'c' }, { sessions })).rejects.toThrow('Acme Docs has no tool mcp_acmedocs_search for this run');
    expect(remote.requests).toMatchObject({ initialize: 1, 'tools/list': 2, 'tools/call': 2 });
    expect(remote.ran).toEqual(['search', 'search']);
    await sessions.close();
  });

  it("gives each run its own session, and each server's settings their own", async () => {
    const remote = sessionServer();
    const one = new McpRunSessions();
    const two = new McpRunSessions();
    await callServerTool(conn(remote), 'mcp_acmedocs_search', { q: 'a' }, { sessions: one });
    await callServerTool(conn(remote), 'mcp_acmedocs_search', { q: 'a' }, { sessions: two });
    await callServerTool(conn(remote, { tokenRef: 'secret:DOCS' }), 'mcp_acmedocs_search', { q: 'a' }, { sessions: one });
    expect([remote.requests.initialize, remote.sessions.size]).toEqual([3, 3]);
    await one.close();
    expect(remote.sessions.size).toBe(1);
    await two.close();
    expect(remote.sessions.size).toBe(0);
  });

  it('sends the credential on every request of the session', async () => {
    const headers: Headers[] = [];
    const remote = sessionServer();
    const recording: McpConnection['fetch'] = async (input, init) => (headers.push(new Request(input, init).headers), remote.fetch(input, init));
    const sessions = new McpRunSessions();
    for (const q of ['a', 'b']) await callServerTool(conn({ fetch: recording }, { tokenRef: 'secret:DOCS' }), 'mcp_acmedocs_search', { q }, { sessions });
    await sessions.close();
    expect(headers.length).toBe(7);
    expect(headers.every((h) => h.get('authorization') === 'Bearer value-of-secret:DOCS')).toBe(true);
  });

  it('connects for itself after the run closed its sessions', async () => {
    const remote = sessionServer();
    const sessions = new McpRunSessions();
    await callServerTool(conn(remote), 'mcp_acmedocs_search', { q: 'a' }, { sessions });
    await sessions.close();
    expect(await callServerTool(conn(remote), 'mcp_acmedocs_search', { q: 'b' }, { sessions })).toEqual({ ok: true, data: 'found b' });
    expect([remote.requests.initialize, remote.requests.DELETE, remote.sessions.size]).toEqual([2, 2, 0]);
  });

  it('closes a session still connecting when the run ends', async () => {
    const remote = sessionServer();
    const sessions = new McpRunSessions();
    const call = callServerTool(conn(remote), 'mcp_acmedocs_search', { q: 'a' }, { sessions });
    await Promise.allSettled([call, sessions.close()]);
    expect(remote.sessions.size).toBe(0);
  });

  it.each(['initialize', 'tools/list'])('stops a call the user stops while its session waits on %s, and leaves the session to the others', async (method) => {
    const remote = sessionServer();
    let stalled = true;
    let waiting!: () => void;
    const sent = new Promise<void>((resolve) => (waiting = resolve));
    let answer!: () => void;
    const answered = new Promise<void>((resolve) => (answer = resolve));
    const slow: McpConnection['fetch'] = async (input, init) => {
      if (stalled && String(init?.body).includes(`"${method}"`)) {
        stalled = false;
        waiting();
        await answered;
      }
      return remote.fetch(input, init);
    };
    const sessions = new McpRunSessions();
    const stop = new AbortController();
    const stopped = callServerTool(conn({ fetch: slow }), 'mcp_acmedocs_search', { q: 'a' }, { sessions, signal: stop.signal });
    const other = callServerTool(conn({ fetch: slow }), 'mcp_acmedocs_search', { q: 'b' }, { sessions });
    await sent;
    stop.abort(new Error('stopped by the user'));
    await expect(stopped).rejects.toThrow('stopped by the user');
    answer();
    expect(await other).toEqual({ ok: true, data: 'found b' });
    expect([remote.requests.initialize, remote.ran]).toEqual([1, ['search']]);
    await sessions.close();
  });

  it('stops a connect still waiting on the server when the run ends, rather than waiting it out', async () => {
    const remote = sessionServer();
    let initializing!: () => void;
    const sent = new Promise<void>((resolve) => (initializing = resolve));
    // A server that never answers initialize; the request ends only when aborted.
    const stalled: McpConnection['fetch'] = async (input, init) => {
      if (!String(init?.body).includes('"initialize"')) return remote.fetch(input, init);
      initializing();
      return new Promise<Response>((_, reject) => init?.signal?.addEventListener('abort', () => reject(init.signal?.reason)));
    };
    const sessions = new McpRunSessions();
    const call = callServerTool(conn({ fetch: stalled }), 'mcp_acmedocs_search', { q: 'a' }, { sessions });
    await sent;
    await sessions.close();
    await expect(call).rejects.toThrow('The run has ended');
    expect(remote.sessions.size).toBe(0);
  });

  it('opens a new session when the server has ended the run\'s, and makes the call once', async () => {
    const remote = sessionServer();
    const sessions = new McpRunSessions();
    await callServerTool(conn(remote), 'mcp_acmedocs_create_page', { title: 'a' }, { sessions, writes: true });
    remote.expire();
    expect(await callServerTool(conn(remote), 'mcp_acmedocs_create_page', { title: 'b' }, { sessions, writes: true })).toEqual({ ok: true, data: 'created' });
    expect(remote.ran).toEqual(['create-page', 'create-page']);
    expect(remote.requests).toMatchObject({ initialize: 2, 'tools/call': 3 });
    await sessions.close();
  });

  it('does not keep a session that failed to connect: the next call connects again', async () => {
    const remote = sessionServer();
    let down = true;
    const flaky: McpConnection['fetch'] = async (input, init) => (down ? new Response('unavailable', { status: 503 }) : remote.fetch(input, init));
    const sessions = new McpRunSessions();
    await expect(callServerTool(conn({ fetch: flaky }), 'mcp_acmedocs_search', { q: 'a' }, { sessions })).rejects.toThrow(/503|unavailable/);
    down = false;
    expect(await callServerTool(conn({ fetch: flaky }), 'mcp_acmedocs_search', { q: 'b' }, { sessions })).toEqual({ ok: true, data: 'found b' });
    await sessions.close();
    expect(remote.sessions.size).toBe(0);
  });

  it('drops a session whose request failed, without retrying anything but a 404', async () => {
    const remote = sessionServer();
    let failCalls = false;
    const failing: McpConnection['fetch'] = async (input, init) =>
      failCalls && init?.method === 'POST' && String(init.body).includes('tools/call') ? new Response('boom', { status: 500 }) : remote.fetch(input, init);
    const sessions = new McpRunSessions();
    await callServerTool(conn({ fetch: failing }), 'mcp_acmedocs_search', { q: 'a' }, { sessions });
    failCalls = true;
    await expect(callServerTool(conn({ fetch: failing }), 'mcp_acmedocs_search', { q: 'b' }, { sessions })).rejects.toThrow(/500|boom/);
    await vi.waitFor(() => expect(remote.sessions.size).toBe(0));
    failCalls = false;
    expect(await callServerTool(conn({ fetch: failing }), 'mcp_acmedocs_search', { q: 'c' }, { sessions })).toEqual({ ok: true, data: 'found c' });
    expect(remote.requests.initialize).toBe(2);
    await sessions.close();
  });

  it('keeps the session, and a call running beside it, when another call on it is stopped or times out', async () => {
    const remote = sessionServer();
    const sessions = new McpRunSessions();
    await callServerTool(conn(remote), 'mcp_acmedocs_search', { q: 'a' }, { sessions });
    const stop = new AbortController();
    const stopped = callServerTool(conn(remote), 'mcp_acmedocs_wait', { q: 'stopped' }, { sessions, signal: stop.signal });
    const timedOut = callServerTool(conn(remote), 'mcp_acmedocs_wait', { q: 'late' }, { sessions, timeoutMs: 50 });
    const beside = callServerTool(conn(remote), 'mcp_acmedocs_wait', { q: 'b' }, { sessions });
    await vi.waitFor(() => expect(remote.ran.filter((t) => t === 'wait').length).toBe(3));
    stop.abort(new Error('stopped by the user'));
    await expect(stopped).rejects.toThrow('stopped by the user');
    await expect(timedOut).rejects.toThrow(/timed out/i);
    remote.release();
    expect(await beside).toEqual({ ok: true, data: 'waited b' });
    expect(await callServerTool(conn(remote), 'mcp_acmedocs_search', { q: 'c' }, { sessions })).toEqual({ ok: true, data: 'found c' });
    expect([remote.requests.initialize, remote.requests.DELETE ?? 0, remote.sessions.size]).toEqual([1, 0, 1]);
    await sessions.close();
  });

  it('connects and lists for every call waiting on the session, not under the signal of the call that started it', async () => {
    const remote = sessionServer();
    const sessions = new McpRunSessions();
    const stop = new AbortController();
    const first = callServerTool(conn(remote), 'mcp_acmedocs_search', { q: 'a' }, { sessions, signal: stop.signal });
    const second = callServerTool(conn(remote), 'mcp_acmedocs_search', { q: 'b' }, { sessions });
    stop.abort(new Error('stopped by the user'));
    await expect(first).rejects.toThrow('stopped by the user');
    expect(await second).toEqual({ ok: true, data: 'found b' });
    expect([remote.requests.initialize, remote.ran]).toEqual([1, ['search']]);
    await sessions.close();
  });

  it('keeps a credential with a line break out of the error a run session throws for it', async () => {
    const secret = 'tok-SECRET-1234\nVALUE-5678';
    const sessions = new McpRunSessions();
    const err = await callServerTool({ server: { ...SERVER, tokenRef: 'secret:DOCS' }, secrets: async () => secret, fetch: sessionServer().fetch }, 'mcp_acmedocs_search', { q: 'a' }, { sessions }).then(
      () => null,
      (e: Error) => e,
    );
    expect(err?.message).toMatch(/invalid header value/);
    expect(err?.message).not.toMatch(/SECRET|VALUE-5678/);
    expect(err?.stack).not.toMatch(/SECRET|VALUE-5678/);
    await sessions.close();
  });
});
