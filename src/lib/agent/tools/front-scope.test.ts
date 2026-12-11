import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import type { ConnectorSettings } from '../connectors/types';
import { executeGetConversation, executeGetConversationComments, executeGetConversationMessages } from './front';

const settings: ConnectorSettings<'front'> = {
  source: 'org-config',
  config: { enabled: true, tokenRef: 'secret:FRONT', inboxIds: ['inb_support'] },
  secrets: async () => 'dummy',
};
const base = 'https://api2.frontapp.com/conversations/cnv_other';
const fetchStub = vi.fn<(url: string, init?: RequestInit) => Promise<Response>>();
const json = (value: unknown) => new Response(JSON.stringify(value));

beforeEach(() => {
  vi.useFakeTimers();
  fetchStub.mockReset();
  vi.stubGlobal('fetch', fetchStub);
});
afterEach(() => {
  vi.useRealTimers();
  vi.unstubAllGlobals();
});

const tools = [
  { name: 'metadata', run: (s = settings) => executeGetConversation({ conversation_id: 'cnv_other' }, s), content: null },
  { name: 'messages', run: (s = settings) => executeGetConversationMessages({ conversation_id: 'cnv_other', limit: 5, max_pages: 1 }, s), content: `${base}/messages?limit=5` },
  { name: 'comments', run: (s = settings) => executeGetConversationComments({ conversation_id: 'cnv_other' }, s), content: `${base}/comments` },
];

describe.each(tools)('Front conversation scope: $name', ({ run, content }) => {
  it.each([true, false])('refuses an outside inbox (embedded: %s) before fetching content', async (embedded) => {
    fetchStub.mockImplementation(async (url) => {
      if (url === base) return json({ id: 'cnv_other', ...(embedded ? { inboxes: [{ id: 'inb_hr' }] } : {}) });
      if (url === `${base}/inboxes`) return json({ _results: [{ id: 'inb_hr' }] });
      if (url === content) return json({ _results: [{ id: 'msg_1', body: 'hr-only' }], _pagination: { next: null } });
      throw new Error(`Unexpected request: ${url}`);
    });
    const done = expect(run()).rejects.toThrow('outside the configured Front inboxes');
    await Promise.all([vi.runAllTimersAsync(), done]);
    expect(fetchStub.mock.calls.map(([url]) => url)).toEqual(embedded ? [base] : [base, `${base}/inboxes`]);
  });

  it.each([true, false])('allows any matching inbox (embedded: %s)', async (embedded) => {
    const inboxes = [{ id: 'inb_hr' }, { id: 'inb_support' }];
    fetchStub.mockImplementation(async (url) => {
      if (url === base) return json({ id: 'cnv_other', ...(embedded ? { inboxes } : {}), _links: { self: base } });
      if (url === `${base}/inboxes`) return json({ _results: inboxes });
      if (url === content) return json({ _results: [{ id: 'item_1', body: 'support' }], _pagination: { next: null } });
      throw new Error(`Unexpected request: ${url}`);
    });
    const done = run();
    await vi.runAllTimersAsync();
    const result = await done;
    expect(result).toMatchObject(content ? { count: 1 } : { id: 'cnv_other' });
    expect(result).not.toHaveProperty('_links');
    expect(fetchStub.mock.calls.map(([url]) => url)).toEqual([base, ...(embedded ? [] : [`${base}/inboxes`]), ...(content ? [content] : [])]);
    expect(fetchStub.mock.calls[0][1]?.headers).toMatchObject({ Authorization: 'Bearer dummy' });
  });

  it('refuses an empty configured scope without a request', async () => {
    const done = expect(run({ ...settings, config: { ...settings.config, inboxIds: [] } })).rejects.toThrow('No Front inbox is configured');
    await Promise.all([vi.runAllTimersAsync(), done]);
    expect(fetchStub).not.toHaveBeenCalled();
  });

  it.each([[], null, {}, [{ id: 42 }]].map((inboxes) => ({ inboxes })))('refuses unusable inbox membership: $inboxes', async ({ inboxes }) => {
    fetchStub.mockImplementation(async (url) => json(url === base ? { id: 'cnv_other', inboxes } : { _results: inboxes }));
    const done = expect(run()).rejects.toThrow('outside the configured Front inboxes');
    await Promise.all([vi.runAllTimersAsync(), done]);
    if (content) expect(fetchStub.mock.calls.map(([url]) => url)).not.toContain(content);
  });

  it('fails closed when the inbox lookup fails', async () => {
    fetchStub.mockImplementation(async (url) => url === base ? json({ id: 'cnv_other' }) : new Response('unavailable', { status: 503 }));
    const done = expect(run()).rejects.toThrow('Front API 503');
    await Promise.all([vi.runAllTimersAsync(), done]);
    if (content) expect(fetchStub.mock.calls.map(([url]) => url)).not.toContain(content);
  });
});

describe('Front conversation id', () => {
  const runners = [
    (id: string) => executeGetConversation({ conversation_id: id }, settings),
    (id: string) => executeGetConversationMessages({ conversation_id: id, limit: 5, max_pages: 1 }, settings),
    (id: string) => executeGetConversationComments({ conversation_id: id }, settings),
  ];

  it.each(['..', '.', '', 'inb_support', 'cnv_1/x', 'cnv_'])('refuses %j without a request', async (id) => {
    for (const run of runners) await expect(run(id)).rejects.toThrow('Invalid Front conversation id');
    expect(fetchStub).not.toHaveBeenCalled();
  });
});
