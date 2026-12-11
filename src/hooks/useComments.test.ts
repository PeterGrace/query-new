// @vitest-environment jsdom
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { act, cleanup, renderHook, waitFor, type RenderHookResult } from '@testing-library/react';
import type { ArtifactComment } from '@/types';
import { useComments } from './useComments';

/**
 * Separate useComments instances on one target stay in step: a message's badge
 * and its open thread each hold their own copy, and only the thread polls.
 * fetch is a stub over an in-memory comment list. Resolving and reopening a
 * thread run against their own fetch stub, set up in that describe.
 */

function comment(id: string, messageId = 'm1'): ArtifactComment {
  return {
    id, artifact_id: null, message_id: messageId, user_id: 'u1', parent_id: null, content: id,
    created_at: '2026-01-15T12:00:00Z', updated_at: '2026-01-15T12:00:00Z', replies: [],
  };
}

let server: Record<string, ArtifactComment[]>;
// When set, the next list fetch answers with the list as it was when called,
// but only once the gate opens: a response that lands late.
let gate: Promise<void> | null;
// When set, the next POST is saved at once but answers only once this opens.
let postGate: Promise<void> | null;
// When set, the next POST saves nothing and answers 500.
let failPost: boolean;
// When set, every list fetch answers this many (fake-timer) ms after it is
// called, with the list as it was when called: a GET slower than the poll.
let listDelayMs: number;
// This many of the next list fetches never answer: each rejects only once aborted.
let hangingLists: number;
const fetchMock = vi.fn(async (url: string, init?: RequestInit) => {
  if (init?.method === 'POST') {
    if (failPost) {
      failPost = false;
      const held = postGate;
      postGate = null;
      if (held) await held;
      return new Response(JSON.stringify({ error: 'boom' }), { status: 500 });
    }
    const body = JSON.parse(String(init.body)) as { messageId: string; content: string };
    const created = comment(body.content, body.messageId);
    server[body.messageId] = [...(server[body.messageId] ?? []), created];
    const held = postGate;
    postGate = null;
    if (held) await held;
    return new Response(JSON.stringify({ comment: created }), { status: 201 });
  }
  const messageId = new URL(url, 'http://localhost').searchParams.get('messageId') ?? '';
  if (hangingLists > 0) {
    hangingLists--;
    return new Promise<Response>((_resolve, reject) => {
      init?.signal?.addEventListener('abort', () => reject(new DOMException('aborted', 'AbortError')));
    });
  }
  const body = JSON.stringify({ comments: server[messageId] ?? [] });
  const held = gate;
  gate = null;
  if (held) await held;
  if (listDelayMs) await new Promise((resolve) => setTimeout(resolve, listDelayMs));
  return new Response(body, { status: 200 });
});
const listFetches = (messageId: string) =>
  fetchMock.mock.calls.filter(([url, init]) => !init?.method && String(url).endsWith(`messageId=${messageId}`)).length;
/** The abort signal of the latest list fetch for a target. */
const lastListSignal = (messageId: string) =>
  fetchMock.mock.calls.filter(([url, init]) => !init?.method && String(url).endsWith(`messageId=${messageId}`)).at(-1)?.[1]?.signal;

beforeEach(() => {
  server = { m1: [], m2: [] };
  gate = null;
  postGate = null;
  failPost = false;
  listDelayMs = 0;
  hangingLists = 0;
  fetchMock.mockClear();
  vi.stubGlobal('fetch', fetchMock);
});

afterEach(() => {
  cleanup();
  vi.useRealTimers();
  vi.unstubAllGlobals();
  vi.restoreAllMocks();
});

type Hook = RenderHookResult<ReturnType<typeof useComments>, unknown>;

/** Mounts an instance and waits until its own first fetch has landed. */
async function mount(messageId: string, poll = false): Promise<Hook> {
  const before = listFetches(messageId);
  const hook = renderHook(() => useComments({ messageId }, { poll }));
  await vi.waitFor(() => {
    expect(listFetches(messageId)).toBe(before + 1);
    expect(hook.result.current.loading).toBe(false);
  });
  return hook;
}

const ids = (hook: Pick<Hook, 'result'>) => hook.result.current.comments.map((c) => c.id);

/**
 * A poll whose response lands only after the thread's own add has. Waits until
 * the thread has nothing in flight, then flushes any refetch it set off.
 */
async function pollLandingAfterOwnAdd() {
  vi.useFakeTimers();
  const thread = await mount('m1', true);
  const badge = await mount('m1');
  let open!: () => void;
  gate = new Promise((resolve) => (open = resolve));
  await act(() => vi.advanceTimersByTimeAsync(5000));
  await act(() => thread.result.current.addComment('mine'));
  await vi.waitFor(() => expect(ids(badge)).toEqual(['mine']));
  await act(async () => open());
  await vi.waitFor(() => expect(thread.result.current.loading).toBe(false));
  await act(() => vi.advanceTimersByTimeAsync(0));
  return { thread, badge };
}

/**
 * A poll that lands after the thread's add is saved but before its response.
 * Returns the list fetches counted once the poll had landed.
 */
async function pollLandingBeforeOwnAddResponse() {
  vi.useFakeTimers();
  const thread = await mount('m1', true);
  const badge = await mount('m1');
  let open!: () => void;
  postGate = new Promise((resolve) => (open = resolve));
  let adding!: Promise<void>;
  act(() => {
    adding = thread.result.current.addComment('mine');
  });
  await act(() => vi.advanceTimersByTimeAsync(5000));
  await vi.waitFor(() => expect(thread.result.current.loading).toBe(false));
  const fetchesAtPoll = listFetches('m1');
  await act(async () => {
    open();
    await adding;
  });
  await vi.waitFor(() => expect(ids(badge)).toEqual(['mine']));
  return { thread, fetchesAtPoll };
}

/**
 * The thread's own add finishes while its first fetch is still in flight, on a
 * target that already has a comment. Waits until the thread shows both.
 */
async function firstFetchOvertakenByOwnAdd() {
  vi.useFakeTimers();
  server.m1 = [comment('old')];
  const badge = await mount('m1');
  let open!: () => void;
  gate = new Promise((resolve) => (open = resolve));
  const thread = renderHook(() => useComments({ messageId: 'm1' }, { poll: true }));
  await act(() => thread.result.current.addComment('mine'));
  await act(async () => open());
  await vi.waitFor(() => expect(ids(thread)).toEqual(['old', 'mine']));
  return { thread, badge };
}

/** A poll finds someone else's comment while the thread's own add is pending, then the add fails. */
async function pollLandingDuringFailedAdd() {
  vi.useFakeTimers();
  const thread = await mount('m1', true);
  const badge = await mount('m1');
  let open!: () => void;
  postGate = new Promise((resolve) => (open = resolve));
  failPost = true;
  let adding!: Promise<void>;
  act(() => {
    adding = thread.result.current.addComment('mine');
  });
  server.m1 = [comment('from-sam')];
  await act(() => vi.advanceTimersByTimeAsync(5000));
  await vi.waitFor(() => {
    expect(listFetches('m1')).toBe(3);
    expect(thread.result.current.loading).toBe(false);
  });
  await act(async () => {
    open();
    await expect(adding).rejects.toThrow('boom');
  });
  return { thread, badge };
}

describe('useComments', () => {
  it("shows a comment added through one instance in another instance's list", async () => {
    const thread = await mount('m1');
    const badge = await mount('m1');
    await act(() => thread.result.current.addComment('first'));
    await vi.waitFor(() => expect(ids(badge)).toEqual(['first']));
  });

  it('does not refetch instances of another target after a change', async () => {
    const thread = await mount('m1');
    await mount('m2');
    await act(() => thread.result.current.addComment('first'));
    expect(listFetches('m2')).toBe(1);
  });

  it('does not refetch the instance that made the change', async () => {
    const thread = await mount('m1');
    await act(() => thread.result.current.addComment('first'));
    expect(listFetches('m1')).toBe(1);
  });

  it("updates a non-polling instance when a poll finds someone else's comment", async () => {
    vi.useFakeTimers();
    const thread = await mount('m1', true);
    const badge = await mount('m1');
    server.m1 = [comment('from-sam')];
    await act(() => vi.advanceTimersByTimeAsync(5000));
    await vi.waitFor(() => expect(ids(badge)).toEqual(['from-sam']));
    expect(ids(thread)).toEqual(['from-sam']);
  });

  it('does not refetch other instances when a poll finds nothing new', async () => {
    vi.useFakeTimers();
    await mount('m1', true);
    await mount('m1');
    await act(() => vi.advanceTimersByTimeAsync(5000));
    // Two mounts plus the one poll: no announcement, so no refetch.
    expect(listFetches('m1')).toBe(3);
  });

  it('does not announce its own change again on its next poll', async () => {
    vi.useFakeTimers();
    const thread = await mount('m1', true);
    const badge = await mount('m1');
    await act(() => thread.result.current.addComment('mine'));
    await vi.waitFor(() => expect(ids(badge)).toEqual(['mine']));
    await act(() => vi.advanceTimersByTimeAsync(5000));
    // Two mounts, the badge's refetch for the add, and the poll: no second refetch.
    expect(listFetches('m1')).toBe(4);
  });

  it("announces someone else's comment that lands after its own change", async () => {
    vi.useFakeTimers();
    const thread = await mount('m1', true);
    const badge = await mount('m1');
    await act(() => thread.result.current.addComment('mine'));
    await vi.waitFor(() => expect(ids(badge)).toEqual(['mine']));
    server.m1 = [...server.m1, comment('from-sam')];
    await act(() => vi.advanceTimersByTimeAsync(5000));
    await vi.waitFor(() => expect(ids(badge)).toEqual(['mine', 'from-sam']));
  });

  it('does not announce from a polling instance that refetched for an announcement', async () => {
    vi.useFakeTimers();
    const author = await mount('m1');
    const thread = await mount('m1', true);
    await act(() => author.result.current.addComment('first'));
    await vi.waitFor(() => expect(ids(thread)).toEqual(['first']));
    await act(() => vi.advanceTimersByTimeAsync(5000));
    // Two mounts, the thread's refetch, and its poll: the author never refetches.
    expect(listFetches('m1')).toBe(4);
  });

  it('keeps its own new comment when an older poll lands after it', async () => {
    const { thread, badge } = await pollLandingAfterOwnAdd();
    expect(ids(thread)).toEqual(['mine']);
    expect(ids(badge)).toEqual(['mine']);
  });

  it('does not announce when an older poll lands after its own change', async () => {
    await pollLandingAfterOwnAdd();
    // Two mounts, the poll, the badge's refetch for the add, and the thread's
    // refetch for the dropped poll: the badge did not refetch for that.
    expect(listFetches('m1')).toBe(5);
  });

  it("shows its own new comment once when a poll lands before the add's response", async () => {
    const { thread } = await pollLandingBeforeOwnAddResponse();
    expect(ids(thread)).toEqual(['mine']);
  });

  it("does not announce a poll that lands before its own add's response", async () => {
    const { fetchesAtPoll } = await pollLandingBeforeOwnAddResponse();
    // Two mounts and the poll: the badge did not refetch for it.
    expect(fetchesAtPoll).toBe(3);
  });

  it("announces someone else's comment after its first fetch was overtaken by its own change", async () => {
    vi.useFakeTimers();
    const badge = await mount('m1');
    let open!: () => void;
    gate = new Promise((resolve) => (open = resolve));
    const thread = renderHook(() => useComments({ messageId: 'm1' }, { poll: true }));
    await act(() => thread.result.current.addComment('mine'));
    await act(async () => open());
    await vi.waitFor(() => expect(thread.result.current.loading).toBe(false));
    await vi.waitFor(() => expect(ids(badge)).toEqual(['mine']));
    server.m1 = [...server.m1, comment('from-sam')];
    await act(() => vi.advanceTimersByTimeAsync(5000));
    await vi.waitFor(() => expect(ids(badge)).toEqual(['mine', 'from-sam']));
  });

  it('shows the existing comments after its first fetch was overtaken by its own add', async () => {
    const { thread } = await firstFetchOvertakenByOwnAdd();
    expect(ids(thread)).toEqual(['old', 'mine']);
  });

  it('does not announce on the next poll after its first fetch was overtaken by its own add', async () => {
    const { badge } = await firstFetchOvertakenByOwnAdd();
    await vi.waitFor(() => expect(ids(badge)).toEqual(['old', 'mine']));
    const before = listFetches('m1');
    await act(() => vi.advanceTimersByTimeAsync(5000));
    // Only the poll itself: the badge did not refetch for it.
    expect(listFetches('m1')).toBe(before + 1);
  });

  it("shows the new target's comments after its own add overtook the switch's first fetch", async () => {
    server.m2 = [comment('old', 'm2')];
    const thread = renderHook(({ messageId }) => useComments({ messageId }), { initialProps: { messageId: 'm1' } });
    await vi.waitFor(() => {
      expect(listFetches('m1')).toBe(1);
      expect(thread.result.current.loading).toBe(false);
    });
    let open!: () => void;
    gate = new Promise((resolve) => (open = resolve));
    thread.rerender({ messageId: 'm2' });
    await act(() => thread.result.current.addComment('mine'));
    await act(async () => open());
    await vi.waitFor(() => expect(ids(thread)).toEqual(['old', 'mine']));
  });

  it("keeps the new target's comments after switching while its own add is pending", async () => {
    server.m2 = [comment('m2-old', 'm2')];
    const thread = renderHook(({ messageId }) => useComments({ messageId }), { initialProps: { messageId: 'm1' } });
    await vi.waitFor(() => {
      expect(listFetches('m1')).toBe(1);
      expect(thread.result.current.loading).toBe(false);
    });
    let open!: () => void;
    postGate = new Promise((resolve) => (open = resolve));
    let adding!: Promise<void>;
    act(() => {
      adding = thread.result.current.addComment('mine');
    });
    thread.rerender({ messageId: 'm2' });
    await vi.waitFor(() => {
      expect(listFetches('m2')).toBe(1);
      expect(thread.result.current.loading).toBe(false);
    });
    await act(async () => {
      open();
      await adding;
    });
    await vi.waitFor(() => expect(ids(thread)).toEqual(['m2-old']));
  });

  it("shows someone else's comment from a poll that landed while its own add failed", async () => {
    const { thread } = await pollLandingDuringFailedAdd();
    await vi.waitFor(() => expect(ids(thread)).toEqual(['from-sam']));
  });

  it("updates a non-polling instance with a poll that landed while its own add failed", async () => {
    const { badge } = await pollLandingDuringFailedAdd();
    await vi.waitFor(() => expect(ids(badge)).toEqual(['from-sam']));
  });

  it("shows someone else's comment in a non-polling instance whose refetch landed after its own add", async () => {
    vi.useFakeTimers();
    const author = await mount('m1');
    const badge = await mount('m1');
    // The badge's refetch for the author's comment lands only after the badge's own add has.
    let open!: () => void;
    gate = new Promise((resolve) => (open = resolve));
    await act(() => author.result.current.addComment('from-sam'));
    await vi.waitFor(() => expect(listFetches('m1')).toBe(3));
    await act(() => badge.result.current.addComment('mine'));
    expect(ids(badge)).toEqual(['mine']);
    await act(async () => open());
    await vi.waitFor(() => expect(ids(badge)).toEqual(['from-sam', 'mine']));
  });

  it('applies a poll whose GET takes longer than the poll interval', async () => {
    vi.useFakeTimers();
    const thread = await mount('m1', true);
    listDelayMs = 7000;
    server.m1 = [comment('from-sam')];
    // Poll at 5 s lands at 12 s; without waiting, polls at 10 s and 15 s would supersede it.
    await act(() => vi.advanceTimersByTimeAsync(12000));
    expect(ids(thread)).toEqual(['from-sam']);
  });

  it('does not start a poll while its previous fetch is in flight', async () => {
    vi.useFakeTimers();
    await mount('m1', true);
    listDelayMs = 7000;
    // Polls at 5 s (lands 12 s) and 15 s (lands 22 s); 10 s and 20 s are skipped.
    await act(() => vi.advanceTimersByTimeAsync(24000));
    expect(listFetches('m1')).toBe(3);
  });

  it('updates a non-polling instance from a poll whose GET takes longer than the poll interval', async () => {
    vi.useFakeTimers();
    await mount('m1', true);
    const badge = await mount('m1');
    listDelayMs = 7000;
    server.m1 = [comment('from-sam')];
    // The poll lands at 12 s and announces; the badge's refetch lands at 19 s.
    await act(() => vi.advanceTimersByTimeAsync(19000));
    expect(ids(badge)).toEqual(['from-sam']);
  });

  it('starts no other poll while a GET hangs, then aborts it and polls again', async () => {
    vi.useFakeTimers();
    const errors = vi.spyOn(console, 'error').mockImplementation(() => {});
    const thread = await mount('m1', true);
    hangingLists = 1;
    await act(() => vi.advanceTimersByTimeAsync(5000));
    const hung = lastListSignal('m1');
    server.m1 = [comment('from-sam')];
    // The poll at 5 s hangs and the polls at 10 s and 15 s are skipped. (Times
    // are from the poll's start; mount() may have advanced the clock a little.)
    await act(() => vi.advanceTimersByTimeAsync(14000));
    expect(listFetches('m1')).toBe(2);
    expect(hung?.aborted).toBe(false);
    expect(thread.result.current.loading).toBe(true);
    // Aborted at 20 s; that tick runs first, so it is skipped too.
    await act(() => vi.advanceTimersByTimeAsync(2000));
    expect(hung?.aborted).toBe(true);
    expect(listFetches('m1')).toBe(2);
    expect(thread.result.current.loading).toBe(false);
    expect(errors).toHaveBeenCalledWith('Failed to fetch comments:', 'no response in 15000 ms');
    // The poll at 25 s applies the change.
    await act(() => vi.advanceTimersByTimeAsync(4000));
    expect(listFetches('m1')).toBe(3);
    expect(ids(thread)).toEqual(['from-sam']);
    expect(thread.result.current.loading).toBe(false);
  });

  it('polls at most once per timeout while every GET hangs', async () => {
    vi.useFakeTimers();
    vi.spyOn(console, 'error').mockImplementation(() => {});
    await mount('m1', true);
    hangingLists = Infinity;
    // Polls at 5 s, 25 s and 45 s, each aborted 15 s later; a poll every 5 s would make 12.
    await act(() => vi.advanceTimersByTimeAsync(60000));
    expect(listFetches('m1')).toBe(4);
    const polls = fetchMock.mock.calls.filter(([, init]) => !init?.method).slice(1);
    expect(polls.map(([, init]) => init?.signal?.aborted)).toEqual([true, true, true]);
  });

  it('polls the new target and aborts the hung GET of the old one after a switch', async () => {
    vi.useFakeTimers();
    const errors = vi.spyOn(console, 'error').mockImplementation(() => {});
    server.m2 = [comment('m2-old', 'm2')];
    const thread = renderHook(({ messageId }) => useComments({ messageId }, { poll: true }), {
      initialProps: { messageId: 'm1' },
    });
    await vi.waitFor(() => {
      expect(listFetches('m1')).toBe(1);
      expect(thread.result.current.loading).toBe(false);
    });
    hangingLists = 1;
    await act(() => vi.advanceTimersByTimeAsync(5000));
    const hung = lastListSignal('m1');
    thread.rerender({ messageId: 'm2' });
    expect(hung?.aborted).toBe(true);
    await act(() => vi.advanceTimersByTimeAsync(0));
    expect(ids(thread)).toEqual(['m2-old']);
    server.m2 = [...server.m2, comment('from-sam', 'm2')];
    await act(() => vi.advanceTimersByTimeAsync(5000));
    expect(listFetches('m2')).toBe(2);
    expect(listFetches('m1')).toBe(2);
    expect(ids(thread)).toEqual(['m2-old', 'from-sam']);
    expect(thread.result.current.loading).toBe(false);
    expect(errors).not.toHaveBeenCalled();
  });

  it('aborts a hung GET on unmount and fetches nothing after', async () => {
    vi.useFakeTimers();
    const errors = vi.spyOn(console, 'error').mockImplementation(() => {});
    const thread = await mount('m1', true);
    hangingLists = 1;
    await act(() => vi.advanceTimersByTimeAsync(5000));
    const hung = lastListSignal('m1');
    thread.unmount();
    expect(hung?.aborted).toBe(true);
    // Checked before the hung GET's timeout would have fired on its own.
    await act(() => vi.advanceTimersByTimeAsync(0));
    expect(vi.getTimerCount()).toBe(0);
    await act(() => vi.advanceTimersByTimeAsync(60000));
    expect(listFetches('m1')).toBe(2);
    expect(errors).not.toHaveBeenCalled();
  });

  it('leaves no timeout pending once a fetch lands', async () => {
    vi.useFakeTimers();
    await mount('m1');
    expect(vi.getTimerCount()).toBe(0);
  });

  it('logs nothing when a superseded GET times out', async () => {
    vi.useFakeTimers();
    const errors = vi.spyOn(console, 'error').mockImplementation(() => {});
    const editor = await mount('m1');
    const badge = await mount('m1');
    hangingLists = 1;
    // The badge's refetch for the first add hangs; the second add's refetch supersedes it.
    await act(() => editor.result.current.addComment('first'));
    await vi.waitFor(() => expect(listFetches('m1')).toBe(3));
    const hung = lastListSignal('m1');
    await act(() => editor.result.current.addComment('second'));
    await vi.waitFor(() => expect(ids(badge)).toEqual(['first', 'second']));
    await act(() => vi.advanceTimersByTimeAsync(20000));
    expect(hung?.aborted).toBe(true);
    expect(errors).not.toHaveBeenCalled();
    expect(ids(badge)).toEqual(['first', 'second']);
    expect(badge.result.current.loading).toBe(false);
    expect(vi.getTimerCount()).toBe(0);
  });

  it('stays loading while it refetches a poll dropped after its own add', async () => {
    vi.useFakeTimers();
    const thread = await mount('m1', true);
    const badge = await mount('m1');
    let openPoll!: () => void;
    gate = new Promise((resolve) => (openPoll = resolve));
    await act(() => vi.advanceTimersByTimeAsync(5000));
    await act(() => thread.result.current.addComment('mine'));
    await vi.waitFor(() => expect(ids(badge)).toEqual(['mine']));
    // The refetch for the dropped poll lands only once this opens.
    let openRefetch!: () => void;
    gate = new Promise((resolve) => (openRefetch = resolve));
    const before = listFetches('m1');
    await act(async () => openPoll());
    await act(() => vi.advanceTimersByTimeAsync(0));
    expect(listFetches('m1')).toBe(before + 1);
    expect(thread.result.current.loading).toBe(true);
    await act(async () => openRefetch());
    await act(() => vi.advanceTimersByTimeAsync(0));
    expect(thread.result.current.loading).toBe(false);
    expect(ids(thread)).toEqual(['mine']);
  });
});

describe('useComments resolution', () => {
  const THREAD: ArtifactComment = {
    id: 'c1', artifact_id: 'a1', message_id: null, user_id: 'u1', parent_id: null, content: 'hi',
    created_at: '2026-01-15T12:00:00Z', updated_at: '2026-01-15T12:00:00Z', replies: [],
  };
  // The initial GET returns one open thread, and each resolve call answers with `resolveReply`.
  let thread: ArtifactComment = THREAD;
  let resolveReply: { ok: boolean; body: unknown } = { ok: true, body: {} };
  const resolutionFetch = vi.fn(async (url: string) => {
    const { ok, body } = url.endsWith('/resolve') ? resolveReply : { ok: true, body: { comments: [thread] } };
    return { ok, json: async () => body } as Response;
  });

  async function renderLoaded() {
    const hook = renderHook(() => useComments({ artifactId: 'a1' }));
    await waitFor(() => expect(hook.result.current.comments).toHaveLength(1));
    return hook;
  }

  beforeEach(() => {
    thread = THREAD;
    resolveReply = { ok: true, body: {} };
    resolutionFetch.mockClear();
    vi.stubGlobal('fetch', resolutionFetch);
  });

  it('resolving keeps the resolver the server returns on the thread', async () => {
    resolveReply = {
      ok: true,
      body: { comment: { ...THREAD, resolved_at: '2026-01-15T13:00:00Z', resolved_by: 'u2', resolved_by_email: 'sam@acme.com' } },
    };
    const { result } = await renderLoaded();
    await act(() => result.current.resolveComment('c1'));
    expect(resolutionFetch).toHaveBeenLastCalledWith('/api/comments/c1/resolve', { method: 'POST' });
    expect(result.current.comments[0]).toMatchObject({
      resolved_at: '2026-01-15T13:00:00Z',
      resolved_by: 'u2',
      resolved_by_email: 'sam@acme.com',
    });
  });

  it('reopening clears who resolved the thread', async () => {
    thread = { ...THREAD, resolved_at: '2026-01-15T13:00:00Z', resolved_by: 'u2', resolved_by_email: 'sam@acme.com' };
    resolveReply = { ok: true, body: { comment: { ...THREAD, resolved_at: null, resolved_by: null } } };
    const { result } = await renderLoaded();
    await act(() => result.current.reopenComment('c1'));
    expect(resolutionFetch).toHaveBeenLastCalledWith('/api/comments/c1/resolve', { method: 'DELETE' });
    expect(result.current.comments[0]).toMatchObject({ resolved_at: null, resolved_by: null, resolved_by_email: undefined });
  });

  it("rejects with the server's error and leaves the thread as it was", async () => {
    resolveReply = { ok: false, body: { error: 'Only the author or someone who can edit this chat can resolve this thread' } };
    const { result } = await renderLoaded();
    await expect(act(() => result.current.resolveComment('c1'))).rejects.toThrow('Only the author');
    expect(result.current.comments[0].resolved_at).toBeUndefined();
  });
});
