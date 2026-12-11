import { describe, it, expect, vi, beforeEach } from 'vitest';
import { switchToChat } from './switch-to-chat';

function ndjsonStream(lines: string[], { hang = false } = {}): Response {
  const encoder = new TextEncoder();
  const stream = new ReadableStream({
    start(controller) {
      for (const line of lines) controller.enqueue(encoder.encode(line + '\n'));
      if (!hang) controller.close();
    },
  });
  return new Response(stream, { status: 200 });
}

function json(body: unknown, status = 200): Response {
  return new Response(JSON.stringify(body), { status });
}

describe('switchToChat', () => {
  const fetchMock = vi.fn();

  beforeEach(() => {
    fetchMock.mockReset();
    vi.stubGlobal('fetch', fetchMock);
  });

  function callsTo(path: string): string[][] {
    return fetchMock.mock.calls
      .filter(([url]) => String(url).includes(path))
      .map((c) => c.map(String));
  }

  it('cancels running and queued runs and waits for the done event', async () => {
    fetchMock.mockImplementation((url: string) => {
      const u = String(url);
      if (u.includes('/api/runs?')) {
        return Promise.resolve(json([
          { id: 'r0', status: 'pending' },
          { id: 'r1', status: 'running' },
          { id: 'r2', status: 'queued' },
          { id: 'r3', status: 'completed' },
        ]));
      }
      if (u.includes('/api/runs/r1/events')) {
        return Promise.resolve(ndjsonStream(['{"type":"text","content":"x"}', '{"type":"done","content":"s1"}']));
      }
      if (u.includes('/cancel')) return Promise.resolve(json({ ok: true }));
      return Promise.resolve(json({}));
    });

    const path = await switchToChat({ sessionId: 's1', dashboardId: 'd1', widgetCount: 3, firstUserMessage: 'hello' });

    expect(path).toBe('/chat/s1');
    expect(callsTo('/api/runs/r0/cancel').length).toBe(1);
    expect(callsTo('/api/runs/r1/cancel').length).toBe(1);
    expect(callsTo('/api/runs/r2/cancel').length).toBe(1);
    expect(callsTo('/api/runs/r3/cancel').length).toBe(0);

    const order = fetchMock.mock.calls.map(([u]) => String(u));
    const eventsIdx = order.findIndex((u) => u.includes('/api/runs/r1/events'));
    const cancelIdx = order.findIndex((u) => u.includes('/api/runs/r1/cancel'));
    expect(eventsIdx).toBeGreaterThanOrEqual(0); // subscription actually happened
    expect(callsTo('/api/runs/r0/events').length).toBe(0); // only the RUNNING run is subscribed
    expect(callsTo('/api/runs/r2/events').length).toBe(0);
    expect(eventsIdx).toBeLessThan(cancelIdx); // ...and before cancel
    // cancel uses POST (the real route only implements POST)
    const cancelCall = fetchMock.mock.calls.find(([u]) => String(u).includes('/api/runs/r1/cancel'))!;
    expect((cancelCall[1] as RequestInit | undefined)?.method).toBe('POST');
  });

  it('treats cancel 404 as success and proceeds after the done timeout', async () => {
    fetchMock.mockImplementation((url: string) => {
      const u = String(url);
      if (u.includes('/api/runs?')) return Promise.resolve(json([{ id: 'r1', status: 'running' }]));
      if (u.includes('/events')) return Promise.resolve(ndjsonStream(['{"type":"text","content":"x"}'], { hang: true }));
      if (u.includes('/cancel')) return Promise.resolve(json({ error: 'gone' }, 404));
      return Promise.resolve(json({}));
    });

    const path = await switchToChat({
      sessionId: 's1', dashboardId: 'd1', widgetCount: 1, firstUserMessage: 'hi', doneTimeoutMs: 50,
    });
    expect(path).toBe('/chat/s1');
  });

  it('retitles then deletes when the dashboard is widget-free', async () => {
    fetchMock.mockImplementation((url: string) => {
      const u = String(url);
      if (u.includes('/api/runs?')) return Promise.resolve(json([]));
      return Promise.resolve(json({ success: true }));
    });

    await switchToChat({ sessionId: 's1', dashboardId: 'd1', widgetCount: 0, firstUserMessage: 'a'.repeat(150) });

    const patch = callsTo('/api/sessions');
    expect(patch.length).toBe(1);
    const del = callsTo('/api/dashboards/d1?if_empty=widgets');
    expect(del.length).toBe(1);
    // retitle happens before delete
    const order = fetchMock.mock.calls.map(([u]) => String(u));
    expect(order.findIndex((u) => u.includes('/api/sessions')))
      .toBeLessThan(order.findIndex((u) => u.includes('/api/dashboards/d1')));
    // title trimmed to 100 chars
    const patchBody = JSON.parse(fetchMock.mock.calls.find(([u]) => String(u).includes('/api/sessions'))![1].body);
    expect(patchBody.title.length).toBe(100);
    expect(patchBody.id).toBe('s1'); // the sessions PATCH contract keys on `id`
    expect(patchBody.sessionId).toBeUndefined();
    const patchCall = fetchMock.mock.calls.find(([u]) => String(u).includes('/api/sessions'))!;
    expect((patchCall[1] as RequestInit | undefined)?.method).toBe('PATCH');
  });

  it('skips cleanup entirely when widgets exist', async () => {
    fetchMock.mockImplementation((url: string) => {
      const u = String(url);
      if (u.includes('/api/runs?')) return Promise.resolve(json([]));
      return Promise.resolve(json({ success: true }));
    });

    await switchToChat({ sessionId: 's1', dashboardId: 'd1', widgetCount: 2, firstUserMessage: 'hi' });

    expect(callsTo('/api/sessions').length).toBe(0);
    expect(callsTo('/api/dashboards').length).toBe(0);
  });

  it('resolves promptly when the event stream closes without a done event', async () => {
    fetchMock.mockImplementation((url: string) => {
      const u = String(url);
      if (u.includes('/api/runs?')) return Promise.resolve(json([{ id: 'r1', status: 'running' }]));
      if (u.includes('/events')) return Promise.resolve(ndjsonStream(['{"type":"text","content":"x"}']));
      if (u.includes('/cancel')) return Promise.resolve(json({ ok: true }));
      return Promise.resolve(json({}));
    });

    const path = await switchToChat({
      sessionId: 's1', dashboardId: 'd1', widgetCount: 1, firstUserMessage: 'hi', doneTimeoutMs: 60_000,
    });
    expect(path).toBe('/chat/s1');
  });

  it('still returns the chat path when every request fails', async () => {
    fetchMock.mockImplementation(() => Promise.reject(new Error('network down')));
    const path = await switchToChat({ sessionId: 's1', dashboardId: 'd1', widgetCount: 0, firstUserMessage: null });
    expect(path).toBe('/chat/s1');
  });

  it('blocks on the done event specifically — not other events — and only cleans up after it', async () => {
    let release: (() => void) | null = null;
    fetchMock.mockImplementation((url: string) => {
      const u = String(url);
      if (u.includes('/api/runs?')) return Promise.resolve(json([{ id: 'r1', status: 'running' }]));
      if (u.includes('/events')) {
        const encoder = new TextEncoder();
        const stream = new ReadableStream({
          start(controller) {
            controller.enqueue(encoder.encode('{"type":"text","content":"x"}\n'));
            release = () => {
              controller.enqueue(encoder.encode('{"type":"done","content":"s1"}\n'));
              controller.close();
            };
          },
        });
        return Promise.resolve(new Response(stream, { status: 200 }));
      }
      if (u.includes('/cancel')) return Promise.resolve(json({ ok: true }));
      return Promise.resolve(json({ success: true }));
    });

    let resolved = false;
    const p = switchToChat({
      sessionId: 's1', dashboardId: 'd1', widgetCount: 0, firstUserMessage: 'hi', doneTimeoutMs: 60_000,
    }).then((r) => { resolved = true; return r; });

    await new Promise((r) => setTimeout(r, 50));
    expect(resolved).toBe(false); // a text event must NOT resolve the wait
    expect(callsTo('/api/sessions').length).toBe(0); // no cleanup before done
    expect(callsTo('/api/dashboards/d1?if_empty=widgets').length).toBe(0);
    release!();
    expect(await p).toBe('/chat/s1');
    expect(callsTo('/api/sessions').length).toBe(1); // cleanup after done
    expect(callsTo('/api/dashboards/d1?if_empty=widgets').length).toBe(1);
  });

  it('keeps the dashboard at exactly one widget (boundary)', async () => {
    fetchMock.mockImplementation((url: string) => {
      const u = String(url);
      if (u.includes('/api/runs?')) return Promise.resolve(json([]));
      return Promise.resolve(json({ success: true }));
    });
    await switchToChat({ sessionId: 's1', dashboardId: 'd1', widgetCount: 1, firstUserMessage: 'hi' });
    expect(callsTo('/api/sessions').length).toBe(0);
    expect(callsTo('/api/dashboards').length).toBe(0);
  });

  it('still cleans up when the runs endpoint returns a non-array payload', async () => {
    fetchMock.mockImplementation((url: string) => {
      const u = String(url);
      if (u.includes('/api/runs?')) return Promise.resolve(json({ error: 'unexpected shape' }));
      return Promise.resolve(json({ success: true }));
    });

    const path = await switchToChat({ sessionId: 's1', dashboardId: 'd1', widgetCount: 0, firstUserMessage: 'hi' });

    expect(path).toBe('/chat/s1');
    expect(callsTo('/api/sessions').length).toBe(1); // cleanup not aborted
    expect(callsTo('/api/dashboards/d1?if_empty=widgets').length).toBe(1);
  });

  it('skips the retitle but still deletes when the first user message is empty', async () => {
    // An images-only message persists content '' — falsy. Pinned contract:
    // no retitle (an empty title is worse), delete still proceeds.
    fetchMock.mockImplementation((url: string) => {
      const u = String(url);
      if (u.includes('/api/runs?')) return Promise.resolve(json([]));
      return Promise.resolve(json({ success: true }));
    });

    await switchToChat({ sessionId: 's1', dashboardId: 'd1', widgetCount: 0, firstUserMessage: '' });

    expect(callsTo('/api/sessions').length).toBe(0); // no retitle
    expect(callsTo('/api/dashboards/d1?if_empty=widgets').length).toBe(1); // delete proceeds
  });

  it('parses a done event split across stream chunks', async () => {
    fetchMock.mockImplementation((url: string) => {
      const u = String(url);
      if (u.includes('/api/runs?')) return Promise.resolve(json([{ id: 'r1', status: 'running' }]));
      if (u.includes('/events')) {
        const encoder = new TextEncoder();
        const full = '{"type":"text","content":"x"}\n{"type":"do';
        const rest = 'ne","content":"s1"}\n';
        const stream = new ReadableStream({
          start(controller) {
            controller.enqueue(encoder.encode(full));
            controller.enqueue(encoder.encode(rest));
            controller.close();
          },
        });
        return Promise.resolve(new Response(stream, { status: 200 }));
      }
      if (u.includes('/cancel')) return Promise.resolve(json({ ok: true }));
      return Promise.resolve(json({}));
    });
    const path = await switchToChat({
      sessionId: 's1', dashboardId: 'd1', widgetCount: 1, firstUserMessage: 'hi', doneTimeoutMs: 60_000,
    });
    expect(path).toBe('/chat/s1');
  });
});
