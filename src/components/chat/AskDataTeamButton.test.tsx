// @vitest-environment jsdom
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { act, cleanup, fireEvent, render, screen, waitFor } from '@testing-library/react';

/**
 * "Ask Data Team" shows only where the org's config names a channel for the
 * data team (/api/slack/status → dataTeam) and names it; the server, not the
 * button, picks where the post goes, and refuses a send whose sender was shown
 * a name that has since changed. The status is asked once per page load; a
 * failed answer isn't kept. Each test loads a fresh module, so its cache starts
 * empty.
 */

const toast = { success: vi.fn(), error: vi.fn() };
vi.mock('sonner', () => ({ toast }));

const fetchMock = vi.fn<(url: string, init?: RequestInit) => Promise<Response>>();
const CHANNEL = { name: 'data-help' };
const status = (body: object, init: ResponseInit = {}) => new Response(JSON.stringify(body), init);

async function loadButton() {
  vi.resetModules();
  return (await import('./AskDataTeamButton')).AskDataTeamButton;
}
const statusCalls = () => fetchMock.mock.calls.filter(([url]) => url === '/api/slack/status').length;

beforeEach(() => {
  fetchMock.mockReset();
  toast.success.mockReset();
  toast.error.mockReset();
  vi.stubGlobal('fetch', fetchMock);
});

afterEach(() => {
  cleanup();
  vi.unstubAllGlobals();
});

describe('AskDataTeamButton', () => {
  it('renders when the org has the data team, every button sharing one status request', async () => {
    fetchMock.mockImplementation(async () => status({ configured: true, dataTeam: CHANNEL }));
    const AskDataTeamButton = await loadButton();

    render(
      <>
        <AskDataTeamButton sessionId="s1" messageId="m1" />
        <AskDataTeamButton sessionId="s1" messageId="m2" />
      </>,
    );

    await waitFor(() => expect(screen.getAllByRole('button', { name: /Ask Data Team/ })).toHaveLength(2));
    expect(statusCalls()).toBe(1);
  });

  it("names the org's channel and leaves the choice of channel to the server", async () => {
    fetchMock.mockImplementation(async (url) => (url === '/api/slack/status' ? status({ configured: true, dataTeam: CHANNEL }) : status({ ok: true })));
    const AskDataTeamButton = await loadButton();

    render(<AskDataTeamButton sessionId="s1" messageId="m1" />);
    fireEvent.click(await screen.findByRole('button', { name: /Ask Data Team/ }));
    expect(screen.getByRole('dialog').textContent).toContain('Send a message to #data-help on Slack');
    fireEvent.click(screen.getByRole('button', { name: 'Send to #data-help' }));

    await waitFor(() => expect(fetchMock.mock.calls.some(([url]) => url === '/api/share-events')).toBe(true));
    const [, init] = fetchMock.mock.calls.find(([url]) => url === '/api/share-events')!;
    expect(JSON.parse(init!.body as string)).toEqual({
      sessionId: 's1',
      messageId: 'm1',
      type: 'ask_data_team',
      destination: 'slack',
      slackChannelName: 'data-help',
    });
    await waitFor(() => expect(toast.success).toHaveBeenCalledExactlyOnceWith('Message sent to #data-help'));
  });

  it('names the new channel after a send is refused because the channel changed, keeping the dialog open', async () => {
    const answers = [status({ configured: true, dataTeam: CHANNEL }), status({ configured: true, dataTeam: { name: 'new-help' } })];
    fetchMock.mockImplementation(async (url) =>
      url === '/api/slack/status' ? answers.shift()! : status({ error: "The data team's channel has changed." }, { status: 409 }),
    );
    const AskDataTeamButton = await loadButton();

    render(<AskDataTeamButton sessionId="s1" messageId="m1" />);
    fireEvent.click(await screen.findByRole('button', { name: /Ask Data Team/ }));
    fireEvent.click(screen.getByRole('button', { name: 'Send to #data-help' }));

    expect(await screen.findByRole('button', { name: 'Send to #new-help' })).toBeTruthy();
    expect(screen.getByRole('dialog').textContent).toContain('Send a message to #new-help on Slack');
    expect(toast.error).toHaveBeenCalledExactlyOnceWith("The data team's channel has changed.");
    expect(toast.success).not.toHaveBeenCalled();
    expect(statusCalls()).toBe(2);
  });

  it.each([
    ['the channel changed but the status cannot be read', 409, 2],
    ['Slack refused the post', 500, 1],
  ])('keeps the dialog and the note when a send fails: %s', async (_why, sendStatus, statusAsked) => {
    const answers = [status({ configured: true, dataTeam: CHANNEL }), status({ error: 'Unavailable' }, { status: 503 })];
    fetchMock.mockImplementation(async (url) => (url === '/api/slack/status' ? answers.shift()! : status({ error: 'Refused' }, { status: sendStatus })));
    const AskDataTeamButton = await loadButton();

    render(<AskDataTeamButton sessionId="s1" messageId="m1" />);
    fireEvent.click(await screen.findByRole('button', { name: /Ask Data Team/ }));
    fireEvent.change(screen.getByRole('textbox'), { target: { value: 'which table has refunds?' } });
    fireEvent.click(screen.getByRole('button', { name: 'Send to #data-help' }));

    await waitFor(() => expect(toast.error).toHaveBeenCalledExactlyOnceWith('Refused'));
    expect(statusCalls()).toBe(statusAsked);
    expect((screen.getByRole('textbox') as HTMLTextAreaElement).value).toBe('which table has refunds?');
    expect((screen.getByRole('button', { name: 'Send to #data-help' }) as HTMLButtonElement).disabled).toBe(false);
  });

  // true is what a build from before the channel was configurable answers.
  it.each([true, { id: 'C_DATA' }, { name: '' }, { name: 7 }])('renders nothing when the status names no channel: %j', async (dataTeam) => {
    fetchMock.mockImplementation(async () => status({ configured: true, dataTeam }));
    const AskDataTeamButton = await loadButton();

    const { container } = render(<AskDataTeamButton sessionId="s1" messageId="m1" />);

    await waitFor(() => expect(statusCalls()).toBe(1));
    await act(async () => {});
    expect(container.innerHTML).toBe('');
  });

  it('renders nothing when the org has no data team', async () => {
    fetchMock.mockImplementation(async () => status({ configured: true, dataTeam: null }));
    const AskDataTeamButton = await loadButton();

    const { container } = render(<AskDataTeamButton sessionId="s1" messageId="m1" />);

    await waitFor(() => expect(statusCalls()).toBe(1));
    // Let the answer land, so an empty render isn't just "not loaded yet".
    await act(async () => {});
    expect(container.innerHTML).toBe('');
  });

  it('asks again after a non-ok answer rather than keeping it until reload', async () => {
    fetchMock.mockImplementationOnce(async () => status({ error: 'Unauthorized' }, { status: 401 }));
    fetchMock.mockImplementation(async () => status({ configured: true, dataTeam: CHANNEL }));
    const AskDataTeamButton = await loadButton();

    const first = render(<AskDataTeamButton sessionId="s1" messageId="m1" />);
    await waitFor(() => expect(statusCalls()).toBe(1));
    await act(async () => {});
    expect(first.container.innerHTML).toBe('');

    render(<AskDataTeamButton sessionId="s1" messageId="m2" />);
    await waitFor(() => expect(statusCalls()).toBe(2));
    // The new button asks again and shows; the first keeps what it was told.
    await waitFor(() => expect(screen.getAllByRole('button', { name: /Ask Data Team/ })).toHaveLength(1));
  });
});
