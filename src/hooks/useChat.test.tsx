// @vitest-environment jsdom
import { afterEach, describe, expect, it, vi } from 'vitest';
import { act, cleanup, renderHook, waitFor } from '@testing-library/react';
import type { ActiveDocument } from '@/types';

/**
 * A viewer who opens a session while someone else's run is going: the session
 * stream replays `run_started` and the run's events back to back. A block in
 * that replay belongs to the run's new reply, not to the answer before it.
 */

vi.mock('@/hooks/useAuth', () => ({ useAuth: () => ({ user: { email: 'viewer@example.com' } }) }));
vi.mock('@/hooks/useModelMode', () => ({ useModelMode: () => ({ model: '' }) }));

const { useChat } = await import('./useChat');

const history = [
  { id: 'u1', role: 'user', content: 'First question', created_at: '2026-11-19T10:00:00Z', metadata: null },
  { id: 'a1', role: 'assistant', content: 'First answer', created_at: '2026-11-19T10:01:00Z', metadata: null },
];
const block = { kind: 'callout', tone: 'caveat', body: 'Partial month.' };

function streamResponse(lines: object[]): Response {
  const body = new ReadableStream({
    start(controller) {
      // One chunk: every line is handled in the same synchronous loop.
      controller.enqueue(new TextEncoder().encode(lines.map((l) => JSON.stringify(l)).join('\n') + '\n'));
    },
  });
  return new Response(body, { status: 200 });
}

afterEach(() => {
  cleanup();
  vi.unstubAllGlobals();
});

describe('useChat replayed run events', () => {
  it("attaches a replayed block to the running run's reply, not the previous answer", async () => {
    let openStream: () => void = () => {};
    const streamGate = new Promise<void>((resolve) => { openStream = resolve; });
    vi.stubGlobal('fetch', vi.fn(async (url: string) => {
      if (url === '/api/sessions?id=s1') return new Response(JSON.stringify({ messages: history }), { status: 200 });
      if (url === '/api/sessions/s1/stream') {
        await streamGate;
        return streamResponse([
          { type: 'connected' },
          { type: 'run_started', runId: 'r2', message: 'Second question', senderEmail: 'owner@example.com' },
          { type: 'run_event', runId: 'r2', event: { type: 'block', block, artifactId: 'b1' } },
        ]);
      }
      return new Response('{}', { status: 404 });
    }));

    const docs: ActiveDocument[] = [];
    const { result } = renderHook(() => useChat({ initialSessionId: 's1', onDocument: (d) => docs.push(d) }));
    await act(async () => { await result.current.loadSession('s1'); });
    await act(async () => { openStream(); });

    await waitFor(() => expect(docs).toHaveLength(1));
    const reply = result.current.messages[result.current.messages.length - 1];
    expect(reply).toMatchObject({ role: 'assistant', isStreaming: true });
    expect(docs[0]).toMatchObject({ type: 'block', artifactId: 'b1', messageId: reply.id });
    expect(docs[0].messageId).not.toBe('a1');
  });

  it('attaches a block to the streaming reply the thread already ends in, when a run it isn’t following starts', async () => {
    let openSecond: () => void = () => {};
    const secondGate = new Promise<void>((resolve) => { openSecond = resolve; });
    vi.stubGlobal('fetch', vi.fn(async (url: string) => {
      if (url === '/api/sessions?id=s1') return new Response(JSON.stringify({ messages: history }), { status: 200 });
      if (url === '/api/sessions/s1/stream') {
        const encode = (lines: object[]) => new TextEncoder().encode(lines.map((l) => JSON.stringify(l)).join('\n') + '\n');
        return new Response(new ReadableStream({
          async start(controller) {
            controller.enqueue(encode([
              { type: 'connected' },
              { type: 'run_started', runId: 'r2', message: 'Second question', senderEmail: 'owner@example.com' },
            ]));
            await secondGate;
            // A run this chat isn't following (r2's done never arrived), replayed
            // in one loop: the block comes before React commits run_started.
            controller.enqueue(encode([
              { type: 'connected' },
              { type: 'run_started', runId: 'r3' },
              { type: 'run_event', runId: 'r3', event: { type: 'block', block, artifactId: 'b1' } },
            ]));
          },
        }), { status: 200 });
      }
      return new Response('{}', { status: 404 });
    }));

    const docs: ActiveDocument[] = [];
    const { result } = renderHook(() => useChat({ initialSessionId: 's1', onDocument: (d) => docs.push(d) }));
    await act(async () => { await result.current.loadSession('s1'); });
    await waitFor(() => expect(result.current.messages.at(-1)).toMatchObject({ role: 'assistant', isStreaming: true }));
    const reply = result.current.messages.at(-1)!;
    await act(async () => { openSecond(); });

    await waitFor(() => expect(docs).toHaveLength(1));
    expect(result.current.messages.at(-1)!.id).toBe(reply.id);
    expect(docs[0]).toMatchObject({ type: 'block', artifactId: 'b1', messageId: reply.id });
  });

  it('attaches a queued run’s block to a reply after the run before it refetched the thread', async () => {
    const afterOtherRun = [
      ...history,
      { id: 'u2', role: 'user', content: 'Other question', created_at: '2026-11-19T10:02:00Z', metadata: null },
      { id: 'a2', role: 'assistant', content: 'Other answer', created_at: '2026-11-19T10:03:00Z', metadata: null },
      { id: 'u3', role: 'user', content: 'My question', created_at: '2026-11-19T10:02:30Z', metadata: null },
    ];
    let sessionLoads = 0;
    let streamConnects = 0;
    vi.stubGlobal('fetch', vi.fn(async (url: string) => {
      if (url === '/api/sessions?id=s1') {
        sessionLoads++;
        return new Response(JSON.stringify({ messages: sessionLoads === 1 ? history : afterOtherRun }), { status: 200 });
      }
      if (url === '/api/chat') {
        return new Response(JSON.stringify({ runId: 'r3', sessionId: 's1', queued: true }), { status: 200 });
      }
      if (url === '/api/sessions/s1/stream') {
        streamConnects++;
        // The connect on mount stays idle; the queued run's own connect sees
        // the other run end (and its refetch drop our placeholder), then ours start.
        if (streamConnects === 1) return new Response(new ReadableStream(), { status: 200 });
        return streamResponse([
          { type: 'connected' },
          { type: 'run_started', runId: 'r2', message: 'Other question', senderEmail: 'owner@example.com' },
          { type: 'run_event', runId: 'r2', event: { type: 'done' } },
          { type: 'run_started', runId: 'r3', message: 'My question' },
        ]);
      }
      if (url.startsWith('/api/runs/r3/events')) {
        return streamResponse([{ type: 'block', block, artifactId: 'b1' }]);
      }
      return new Response('{}', { status: 404 });
    }));

    const docs: ActiveDocument[] = [];
    const { result } = renderHook(() => useChat({ initialSessionId: 's1', onDocument: (d) => docs.push(d) }));
    await act(async () => { await result.current.loadSession('s1'); });
    await act(async () => { await result.current.sendMessage('My question'); });

    await waitFor(() => expect(docs).toHaveLength(1));
    const reply = result.current.messages.at(-1)!;
    expect(reply).toMatchObject({ role: 'assistant', isStreaming: true });
    expect(docs[0]).toMatchObject({ type: 'block', artifactId: 'b1', messageId: reply.id });
  });
});
