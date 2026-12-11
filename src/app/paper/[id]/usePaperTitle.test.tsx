// @vitest-environment jsdom
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { act, cleanup, renderHook } from '@testing-library/react';
import type { PaperDetail } from '@/lib/paper/types';
import { usePaperTitle } from './usePaperTitle';

/** The title saves on its own: what's typed is never reported saved, or dropped, before the server has it. */

const PAPER_ID = '11111111-1111-4111-8111-111111111111';
let replies: Array<() => Promise<Response>> = [];
const patches = () => vi.mocked(fetch).mock.calls.map(([, init]) => ({ ...JSON.parse(String(init!.body)), keepalive: init!.keepalive }));

beforeEach(() => {
  vi.useFakeTimers();
  replies = [];
  vi.stubGlobal(
    'fetch',
    vi.fn(async (_url: string, init?: RequestInit) => {
      const reply = replies.shift();
      if (reply) return reply();
      return Response.json({ id: PAPER_ID, title: JSON.parse(String(init!.body)).title } as Partial<PaperDetail>);
    }),
  );
});
afterEach(() => {
  cleanup();
  vi.useRealTimers();
  vi.unstubAllGlobals();
});

function setup() {
  const onSaved = vi.fn();
  const hook = renderHook(() => usePaperTitle(PAPER_ID, 'Untitled', onSaved));
  return { ...hook, onSaved };
}
const advance = (ms: number) => act(() => vi.advanceTimersByTimeAsync(ms));

describe('usePaperTitle', () => {
  it('says saving, not saved, through the pause and the PATCH, then saved', async () => {
    const { result, onSaved } = setup();
    act(() => result.current.setTitle('Q4 plan'));
    expect(result.current.status).toBe('saving');
    expect(result.current.draft).toBe('Q4 plan');
    await advance(599);
    expect(fetch).not.toHaveBeenCalled();
    expect(result.current.status).toBe('saving');
    await advance(1);
    expect(patches()).toEqual([{ title: 'Q4 plan', if_title_in: expect.any(Array), keepalive: true }]);
    expect(result.current.status).toBe('saved');
    expect(result.current.draft).toBeNull();
    expect(onSaved).toHaveBeenCalledWith(expect.objectContaining({ title: 'Q4 plan' }));
  });

  it('sends a title still waiting out the pause when the page is hidden', async () => {
    const { result } = setup();
    act(() => result.current.setTitle('Renamed'));
    act(() => void window.dispatchEvent(new Event('pagehide')));
    expect(patches()).toEqual([{ title: 'Renamed', if_title_in: expect.any(Array), keepalive: true }]);
    // Not sent twice when the pause would have ended.
    await advance(1000);
    expect(fetch).toHaveBeenCalledTimes(1);
  });

  it('sends a title still waiting out the pause on unmount', () => {
    const { result, unmount } = setup();
    act(() => result.current.setTitle('Renamed'));
    unmount();
    expect(patches()).toEqual([{ title: 'Renamed', if_title_in: expect.any(Array), keepalive: true }]);
  });

  it.each([
    ['a 429', () => Promise.resolve(new Response(null, { status: 429 }))],
    ['a 500', () => Promise.resolve(new Response(null, { status: 500 }))],
    ['a network error', () => Promise.reject(new TypeError('Failed to fetch'))],
  ])('keeps the title %s refused, reports it, and saves it on retry', async (_, reply) => {
    const { result, onSaved } = setup();
    replies.push(reply);
    act(() => result.current.setTitle('Kept'));
    await advance(600);
    expect(result.current.status).toBe('failed');
    expect(result.current.draft).toBe('Kept');
    expect(onSaved).not.toHaveBeenCalled();

    act(() => result.current.retry());
    await advance(0);
    expect(fetch).toHaveBeenCalledTimes(2);
    expect(result.current.status).toBe('saved');
    expect(result.current.draft).toBeNull();
  });

  it('tries a refused title once more when the page is hidden', async () => {
    const { result } = setup();
    replies.push(() => Promise.resolve(new Response(null, { status: 500 })));
    act(() => result.current.setTitle('Kept'));
    await advance(600);
    act(() => void window.dispatchEvent(new Event('pagehide')));
    expect(patches()).toEqual([{ title: 'Kept', if_title_in: expect.any(Array), keepalive: true }, { title: 'Kept', if_title_in: expect.any(Array), keepalive: true }]);
  });

  it("doesn't let an older title's answer clear a newer draft", async () => {
    const { result, onSaved } = setup();
    let answer!: (res: Response) => void;
    replies.push(() => new Promise<Response>((resolve) => (answer = resolve)));
    act(() => result.current.setTitle('Old'));
    await advance(600);
    act(() => result.current.setTitle('New'));
    await act(async () => answer(Response.json({ id: PAPER_ID, title: 'Old' })));
    expect(result.current.draft).toBe('New');
    expect(result.current.status).toBe('saving');
    await advance(600);
    expect(result.current.draft).toBeNull();
    expect(onSaved).toHaveBeenLastCalledWith(expect.objectContaining({ title: 'New' }));
  });
  /** A server that applies a PATCH only over a title in its if_title_in, answering when the test says. */
  function server(initial: string) {
    const stored = { title: initial };
    const pending: Array<{ title: string; land: () => void }> = [];
    vi.mocked(fetch).mockImplementation((_url, init) => {
      const body = JSON.parse(String(init!.body)) as { title: string; if_title_in?: string[] };
      return new Promise<Response>((resolve) => {
        pending.push({
          title: body.title,
          land: () => {
            if (body.if_title_in && !body.if_title_in.includes(stored.title)) return resolve(Response.json({ error: 'changed', title: stored.title }, { status: 409 }));
            stored.title = body.title;
            resolve(Response.json({ id: PAPER_ID, title: body.title }));
          },
        });
      });
    });
    return { stored, pending };
  }

  it('sends a title typed while one is out after it is answered, so the older never lands last', async () => {
    const srv = server('Untitled');
    const { result } = setup();
    act(() => result.current.setTitle('Old'));
    await advance(600);
    act(() => result.current.setTitle('New'));
    await advance(600);
    // Queued behind Old, not sent beside it.
    expect(srv.pending.map((p) => p.title)).toEqual(['Old']);
    await act(async () => srv.pending.shift()!.land());
    await advance(0);
    expect(srv.pending.map((p) => p.title)).toEqual(['New']);
    expect(patches()[1].if_title_in).toEqual(['Old']);
    await act(async () => srv.pending.shift()!.land());
    await advance(0);
    expect(srv.stored.title).toBe('New');
    expect(result.current.status).toBe('saved');
    expect(result.current.draft).toBeNull();
  });

  it('sends the latest at once when the page is hidden with an older one out, and the older can no longer overwrite it', async () => {
    const srv = server('Untitled');
    const { result } = setup();
    act(() => result.current.setTitle('Old'));
    await advance(600);
    act(() => result.current.setTitle('New'));
    act(() => void window.dispatchEvent(new Event('pagehide')));
    expect(srv.pending.map((p) => p.title)).toEqual(['Old', 'New']);
    expect(patches().map((p) => p.if_title_in)).toEqual([['Untitled'], ['Untitled', 'Old']]);
    // New lands first, then the older Old: refused.
    const [old, latest] = srv.pending.splice(0);
    await act(async () => latest.land());
    await act(async () => old.land());
    await advance(0);
    expect(srv.stored.title).toBe('New');
    expect(fetch).toHaveBeenCalledTimes(2);
  });

  it('renames over a title someone else stored meanwhile', async () => {
    const srv = server('Theirs');
    const { result } = setup();
    act(() => result.current.setTitle('Mine'));
    await advance(600);
    await act(async () => srv.pending.shift()!.land());
    await advance(0);
    expect(srv.pending.map((p) => p.title)).toEqual(['Mine']);
    expect(patches()[1].if_title_in).toEqual(['Theirs']);
    await act(async () => srv.pending.shift()!.land());
    await advance(0);
    expect(srv.stored.title).toBe('Mine');
    expect(result.current.status).toBe('saved');
  });
});
