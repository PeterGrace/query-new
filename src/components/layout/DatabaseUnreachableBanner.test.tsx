// @vitest-environment jsdom
import { afterEach, describe, expect, it, vi } from 'vitest';
import { act, cleanup, render, screen, waitFor } from '@testing-library/react';

/** The development banner over a fake /api/health?probe=ready. */

const { DatabaseUnreachableBanner, SETUP_GUIDE_URL } = await import('./DatabaseUnreachableBanner');

function health(...statuses: Array<number | 'network'>) {
  const fetchMock = vi.fn(async (_url: string, _init?: RequestInit) => {
    const status = statuses.length > 1 ? statuses.shift()! : statuses[0];
    if (status === 'network') throw new TypeError('Failed to fetch');
    return new Response('{}', { status });
  });
  vi.stubGlobal('fetch', fetchMock);
  return fetchMock;
}

const focus = () => act(async () => { window.dispatchEvent(new Event('focus')); });
const tick = (ms: number) => act(async () => { await vi.advanceTimersByTimeAsync(ms); });

afterEach(() => {
  cleanup();
  vi.useRealTimers();
  vi.unstubAllGlobals();
  vi.restoreAllMocks();
});

describe('DatabaseUnreachableBanner', () => {
  it('shows while the readiness probe answers 503, with the setup guide', async () => {
    const fetchMock = health(503);
    render(<DatabaseUnreachableBanner enabled />);
    expect((await screen.findByRole('alert')).textContent).toBe(
      "The app's database isn't reachable, so nothing will load or save. The terminal running npm run dev says why.Setup guide",
    );
    expect(screen.getByRole('link', { name: 'Setup guide' }).getAttribute('href')).toBe(SETUP_GUIDE_URL);
    expect(fetchMock).toHaveBeenCalledWith('/api/health?probe=ready', { cache: 'no-store' });
  });

  it.each([[200], [500], ['network' as const]])('shows nothing when the probe answers %s', async (status) => {
    const fetchMock = health(status);
    render(<DatabaseUnreachableBanner enabled />);
    await act(async () => {});
    expect(fetchMock).toHaveBeenCalledOnce();
    expect(screen.queryByRole('alert')).toBeNull();
  });

  it('re-checks every 5 s while shown, goes away once the database answers, then stops polling', async () => {
    vi.useFakeTimers({ shouldAdvanceTime: true });
    const fetchMock = health(503, 503, 200);
    render(<DatabaseUnreachableBanner enabled />);
    await screen.findByRole('alert');
    await tick(5_000);
    expect(fetchMock).toHaveBeenCalledTimes(2);
    expect(screen.queryByRole('alert')).not.toBeNull();
    await tick(5_000);
    await waitFor(() => expect(screen.queryByRole('alert')).toBeNull());
    expect(fetchMock).toHaveBeenCalledTimes(3);
    await tick(20_000);
    expect(fetchMock).toHaveBeenCalledTimes(3);
  });

  it('skips the timed re-check in a hidden tab', async () => {
    vi.useFakeTimers({ shouldAdvanceTime: true });
    const fetchMock = health(503);
    vi.spyOn(document, 'visibilityState', 'get').mockReturnValue('hidden');
    render(<DatabaseUnreachableBanner enabled />);
    await screen.findByRole('alert');
    await tick(15_000);
    expect(fetchMock).toHaveBeenCalledOnce();
  });

  it('checks again on focus: shows a database that stopped after load, keeps showing through a failed check, hides once it answers', async () => {
    const fetchMock = health(200, 503, 'network', 200);
    render(<DatabaseUnreachableBanner enabled />);
    await act(async () => {});
    expect(screen.queryByRole('alert')).toBeNull();
    await focus();
    await screen.findByRole('alert');
    await focus();
    await waitFor(() => expect(fetchMock).toHaveBeenCalledTimes(3));
    expect(screen.queryByRole('alert')).not.toBeNull();
    await focus();
    await waitFor(() => expect(screen.queryByRole('alert')).toBeNull());
  });

  it('renders nothing and asks nothing outside development', async () => {
    const fetchMock = health(503);
    expect(process.env.NODE_ENV).not.toBe('development');
    render(<DatabaseUnreachableBanner />);
    await focus();
    expect(screen.queryByRole('alert')).toBeNull();
    expect(fetchMock).not.toHaveBeenCalled();
  });
});
