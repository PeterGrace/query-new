// @vitest-environment jsdom
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { act, cleanup, renderHook } from '@testing-library/react';

/**
 * useChat.loadSession over a fake GET /api/sessions?id=: it keeps whether the
 * user may run SQL through the session's SQL editor (canDownload), which every
 * ChatPanel caller passes on. The session stream stays pending until unmount.
 */

vi.mock('@/hooks/useAuth', () => ({ useAuth: () => ({ user: null }) }));
vi.mock('@/hooks/useModelMode', () => ({ useModelMode: () => ({ model: 'default' }) }));

const { useChat } = await import('./useChat');

let session: Record<string, unknown>;
let sessionStatus: number;

function fakeFetch(url: string, init?: RequestInit): Promise<Response> {
  if (url === '/api/sessions?id=s1') {
    return Promise.resolve(Response.json({ messages: [], members: [], ...session }, { status: sessionStatus }));
  }
  // The session stream: open until the hook aborts it. (jsdom's DOMException
  // isn't an Error, so the hook would schedule a reconnect timer.)
  return new Promise((_, reject) => {
    init?.signal?.addEventListener('abort', () => reject(Object.assign(new Error('aborted'), { name: 'AbortError' })));
  });
}

beforeEach(() => {
  session = {};
  sessionStatus = 200;
  sessionStorage.clear();
  vi.stubGlobal('fetch', vi.fn(fakeFetch));
});

afterEach(() => {
  cleanup();
  vi.unstubAllGlobals();
});

async function loadS1() {
  const { result } = renderHook(() => useChat({ initialSessionId: 's1' }));
  await act(() => result.current.loadSession('s1'));
  return result.current;
}

describe('useChat canDownload', () => {
  it('is false for a passed-in session before its load returns', () => {
    const { result } = renderHook(() => useChat({ initialSessionId: 's1' }));
    expect(result.current.canDownload).toBe(false);
  });

  it('is true for a new chat with no session yet', () => {
    const { result } = renderHook(() => useChat());
    expect(result.current.canDownload).toBe(true);
  });

  it('is false after loading a session the server says the user may not download from', async () => {
    session = { canEdit: true, canDownload: false };
    expect((await loadS1()).canDownload).toBe(false);
  });

  it('is true after loading a session the server says the user may download from', async () => {
    session = { canEdit: false, canDownload: true };
    expect((await loadS1()).canDownload).toBe(true);
  });

  it('is false when the session response carries no canDownload', async () => {
    expect((await loadS1()).canDownload).toBe(false);
  });

  it('is false when the session fails to load (404 for a dashboard org-editor with no session grant)', async () => {
    sessionStatus = 404;
    session = { error: 'Session not found' };
    expect((await loadS1()).canDownload).toBe(false);
  });
});
