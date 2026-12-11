// @vitest-environment jsdom
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { act, cleanup, renderHook, waitFor } from '@testing-library/react';
import type { SessionPlan } from '@/lib/plans/types';
import { usePlan } from './usePlan';

/** usePlan over a fake /api/sessions/[id]/plan. */

const plan = (over: Partial<SessionPlan> = {}): SessionPlan => ({
  id: 'p1',
  sessionId: 's1',
  purpose: 'Why did ARR dip?',
  steps: [{ id: 's1', title: 'Find tables', status: 'pending' }],
  version: 2,
  updatedBy: 'agent',
  updatedAt: '2026-11-13T00:00:00.000Z',
  ...over,
});

let getBody: { plan: SessionPlan | null; canEdit: boolean };
let patchResponse: Response;
const fetchMock = vi.fn((url: string, init?: RequestInit) => {
  if (init?.method === 'PATCH') return Promise.resolve(patchResponse);
  return Promise.resolve(Response.json(getBody));
});

beforeEach(() => {
  getBody = { plan: plan(), canEdit: true };
  fetchMock.mockClear();
  vi.stubGlobal('fetch', fetchMock);
});

afterEach(() => {
  cleanup();
  vi.unstubAllGlobals();
});

describe('usePlan', () => {
  it('loads the session plan and whether the user may edit it', async () => {
    const { result } = renderHook(() => usePlan('s1'));
    await waitFor(() => expect(result.current.plan?.version).toBe(2));
    expect(result.current.canEdit).toBe(true);
    expect(fetchMock).toHaveBeenCalledWith('/api/sessions/s1/plan');
  });

  it('takes newer copies from the stream and ignores replayed older ones', async () => {
    const { result } = renderHook(() => usePlan('s1'));
    await waitFor(() => expect(result.current.plan).not.toBeNull());
    act(() => result.current.applyPlan(plan({ version: 3, steps: [{ id: 's1', title: 'Find tables', status: 'done' }] })));
    expect(result.current.plan?.steps[0].status).toBe('done');
    act(() => result.current.applyPlan(plan({ version: 1 })));
    expect(result.current.plan?.version).toBe(3);
    // Another session's plan never shows here.
    act(() => result.current.applyPlan(plan({ sessionId: 's2', version: 9 })));
    expect(result.current.plan?.version).toBe(3);
  });

  it('keeps a plan that arrived live over an empty load that was already in flight', async () => {
    getBody = { plan: null, canEdit: true };
    const { result } = renderHook(() => usePlan('s1'));
    act(() => result.current.applyPlan(plan({ version: 1 })));
    await waitFor(() => expect(fetchMock).toHaveBeenCalled());
    await act(async () => {});
    expect(result.current.plan?.version).toBe(1);
  });

  it('saves against the version the edit was opened on, not a newer one shown since', async () => {
    patchResponse = Response.json({ error: 'stale', plan: plan({ version: 3 }) }, { status: 409 });
    const { result } = renderHook(() => usePlan('s1'));
    await waitFor(() => expect(result.current.plan).not.toBeNull());
    // The form opened at v2; the agent then wrote v3.
    act(() => result.current.applyPlan(plan({ version: 3 })));
    await act(async () => {
      await result.current.save({ version: 2, purpose: 'Mine' });
    });
    const [, init] = fetchMock.mock.calls.find(([, i]) => i?.method === 'PATCH')!;
    expect(JSON.parse(String(init?.body))).toEqual({ version: 2, purpose: 'Mine' });
  });

  it('applies a saved edit', async () => {
    patchResponse = Response.json({ plan: plan({ version: 3, purpose: 'New' }), steered: false });
    const { result } = renderHook(() => usePlan('s1'));
    await waitFor(() => expect(result.current.plan).not.toBeNull());
    let saved: unknown;
    await act(async () => {
      saved = await result.current.save({ version: 2, purpose: 'New' });
    });
    expect(saved).toEqual({ ok: true });
    expect(result.current.plan?.purpose).toBe('New');
  });

  it('hands back the latest plan when the edit was made against a stale one', async () => {
    patchResponse = Response.json({ error: 'stale', plan: plan({ version: 5, purpose: 'Theirs' }) }, { status: 409 });
    const { result } = renderHook(() => usePlan('s1'));
    await waitFor(() => expect(result.current.plan).not.toBeNull());
    let saved: { ok: boolean; error?: string; latest?: SessionPlan } | undefined;
    await act(async () => {
      saved = await result.current.save({ version: 2, purpose: 'Mine' });
    });
    expect(saved?.ok).toBe(false);
    expect(saved?.error).toMatch(/changed while you were editing/);
    expect(saved?.latest?.version).toBe(5);
    expect(result.current.plan?.purpose).toBe('Theirs');
  });
});
