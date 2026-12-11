// @vitest-environment jsdom
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { act, cleanup, renderHook } from '@testing-library/react';

/**
 * When the notifications list is fetched: on open, again after a failed fetch,
 * and again once the SSE stream has sent a count since; one stream per hook.
 */

const { useNotifications } = await import('./useNotifications');

class FakeEventSource {
  static instances: FakeEventSource[] = [];
  onmessage: ((e: { data: string }) => void) | null = null;
  closed = false;
  constructor(public url: string) {
    FakeEventSource.instances.push(this);
  }
  close() {
    this.closed = true;
  }
}

let ok: boolean;
const fetchMock = vi.fn(async (url: string, _init?: RequestInit) =>
  ({
    ok,
    json: async () =>
      String(url).includes('archive-all') ? { unreadCount: 0 } : { notifications: [{ id: 'n1', createdAt: '2026-11-24T10:00:00.123Z' }] },
  }) as Response,
);
const lists = () => fetchMock.mock.calls.filter(([u]) => String(u).startsWith('/api/notifications?'));
const unread = (count: number) =>
  act(async () => {
    FakeEventSource.instances[0].onmessage?.({ data: JSON.stringify({ type: 'unread_count', count }) });
  });

beforeEach(() => {
  ok = true;
  FakeEventSource.instances = [];
  fetchMock.mockClear();
  vi.stubGlobal('fetch', fetchMock);
  vi.stubGlobal('EventSource', FakeEventSource);
});

afterEach(() => {
  cleanup();
  vi.unstubAllGlobals();
});

describe('useNotifications', () => {
  it('opens one stream and closes it on unmount', () => {
    const { unmount } = renderHook(() => useNotifications());
    expect(FakeEventSource.instances.map((es) => es.url)).toEqual(['/api/notifications/stream']);
    unmount();
    expect(FakeEventSource.instances[0].closed).toBe(true);
  });

  it('fetches on the first open and reuses the list while the count holds', async () => {
    const { result } = renderHook(() => useNotifications());
    await act(() => result.current.load());
    expect(result.current.notifications).toEqual([{ id: 'n1', createdAt: '2026-11-24T10:00:00.123Z' }]);
    await act(() => result.current.load());
    expect(lists()).toHaveLength(1);
  });

  it('retries on the next open after a failed fetch', async () => {
    ok = false;
    const { result } = renderHook(() => useNotifications());
    await act(() => result.current.load());
    expect(result.current.notifications).toEqual([]);
    ok = true;
    await act(() => result.current.load());
    expect(lists()).toHaveLength(2);
    expect(result.current.notifications).toEqual([{ id: 'n1', createdAt: '2026-11-24T10:00:00.123Z' }]);
  });

  it('fetches again when a notification arrives after the list was loaded', async () => {
    const { result } = renderHook(() => useNotifications());
    await unread(1);
    await act(() => result.current.load());
    await unread(2);
    await act(() => result.current.load());
    expect(lists()).toHaveLength(2);
  });

  it('fetches again when a notification arrives after one was read, though the count is back where it was', async () => {
    const { result } = renderHook(() => useNotifications());
    await unread(1);
    await act(() => result.current.load());
    await act(() => result.current.markRead('n1'));
    await unread(0);
    await unread(1);
    expect(result.current.unreadCount).toBe(1);
    await act(() => result.current.load());
    expect(lists()).toHaveLength(2);
  });

  it('clears only the loaded IDs, then refetches the inbox and, on next open, Archived', async () => {
    const { result } = renderHook(() => useNotifications());
    await unread(1);
    await act(() => result.current.load());
    await act(() => result.current.loadArchived());
    await act(() => result.current.clearAll());
    expect(fetchMock).toHaveBeenCalledWith('/api/notifications/archive-all', expect.objectContaining({ method: 'PATCH', body: JSON.stringify({ ids: ['n1'] }) }));
    expect(lists().filter(([u]) => !String(u).includes('archived'))).toHaveLength(2);
    expect(result.current.unreadCount).toBe(0);
    expect(result.current.archived).toBeNull();
  });

  it('invalidates another client after an archive event, even when the unread count stays at zero', async () => {
    const first = renderHook(() => useNotifications());
    const second = renderHook(() => useNotifications());
    await act(() => first.result.current.load());
    await act(() => second.result.current.load());
    expect(lists()).toHaveLength(2);

    await act(() => first.result.current.clearAll());
    const fetchedAfterClear = lists().length;
    // The committed archive publishes to each open stream, not only the initiator.
    await act(async () => {
      for (const es of FakeEventSource.instances) {
        es.onmessage?.({ data: JSON.stringify({ type: 'unread_count', count: 0, latestId: 'n1' }) });
      }
    });
    await act(() => second.result.current.load());
    expect(lists()).toHaveLength(fetchedAfterClear + 1);
    expect(second.result.current.unreadCount).toBe(0);
  });

  it('does nothing when Clear all has no loaded rows', async () => {
    const { result } = renderHook(() => useNotifications());
    await act(() => result.current.clearAll());
    expect(fetchMock).not.toHaveBeenCalled();
  });

  it('fetches again when a count arrives while a fetch is in flight', async () => {
    const { result } = renderHook(() => useNotifications());
    await unread(1);
    let first!: Promise<void>;
    act(() => {
      first = result.current.load();
    });
    await unread(2);
    await act(() => first);
    await act(() => result.current.load());
    expect(lists()).toHaveLength(2);
  });
});
