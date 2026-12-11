import { afterEach, describe, expect, it, vi } from 'vitest';

let token: string | null = 'xoxb-org';
vi.mock('./credentials', () => ({ getSlackCredentials: async () => (token ? { botToken: token } : null) }));

const { getSlackNamesByEmail, SLACK_NAMES_TTL_MS } = await import('./directory');

const page = (members: object[], next = '') => ({ json: async () => ({ ok: true, members, response_metadata: { next_cursor: next } }) }) as Response;

afterEach(() => {
  vi.unstubAllGlobals();
  token = 'xoxb-org';
});

describe('getSlackNamesByEmail', () => {
  it("maps each person's email to their Slack name, across pages, skipping bots and deactivated people", async () => {
    const fetchMock = vi.fn()
      .mockResolvedValueOnce(page([{ profile: { email: 'DANA@acme.com', display_name: 'dana', real_name: 'Dana W' } }, { is_bot: true, profile: { email: 'bot@acme.com', real_name: 'Bot' } }], 'c2'))
      .mockResolvedValueOnce(page([{ deleted: true, profile: { email: 'old@acme.com', real_name: 'Old' } }, { profile: { email: 'jane@acme.com', real_name: 'Jane Doe' } }]));
    vi.stubGlobal('fetch', fetchMock);
    const names = await getSlackNamesByEmail('org-a', 0);
    expect([...names]).toEqual([['dana@acme.com', 'dana'], ['jane@acme.com', 'Jane Doe']]);
    expect(String(fetchMock.mock.calls[1][0])).toContain('cursor=c2');
    expect(fetchMock.mock.calls[0][1]).toEqual({ headers: { Authorization: 'Bearer xoxb-org' } });
  });

  it('reuses the names until they are old, per org', async () => {
    const fetchMock = vi.fn(async () => page([]));
    vi.stubGlobal('fetch', fetchMock);
    await getSlackNamesByEmail('org-b', 0);
    await getSlackNamesByEmail('org-b', SLACK_NAMES_TTL_MS - 1);
    expect(fetchMock).toHaveBeenCalledTimes(1);
    await getSlackNamesByEmail('org-b', SLACK_NAMES_TTL_MS);
    expect(fetchMock).toHaveBeenCalledTimes(2);
  });

  it('is empty for an org without Slack, and when Slack fails (tried again next time)', async () => {
    token = null;
    vi.stubGlobal('fetch', vi.fn());
    expect((await getSlackNamesByEmail('org-c', 0)).size).toBe(0);

    token = 'xoxb-org';
    const error = vi.spyOn(console, 'error').mockImplementation(() => {});
    const failing = vi.fn(async () => ({ json: async () => ({ ok: false, error: 'missing_scope' }) }) as Response);
    vi.stubGlobal('fetch', failing);
    expect((await getSlackNamesByEmail('org-d', 0)).size).toBe(0);
    await getSlackNamesByEmail('org-d', 1);
    expect(failing).toHaveBeenCalledTimes(2);
    error.mockRestore();
  });
});
