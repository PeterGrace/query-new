import { toolActivityLabel } from '@/lib/tool-activity';

/**
 * Runs a question from a workflow app through the workflow's agent, using the
 * normal fire-and-forget chat path (POST /api/chat → run events stream). All
 * asks from one page share a session, so "Continue in chat" lands on the
 * whole conversation.
 */
export function createAskClient(workflowId: string) {
  let sessionId: string | null = null;

  async function ask(
    question: string,
    handlers: { onDelta?: (text: string) => void; onStatus?: (status: string) => void; signal?: AbortSignal } = {},
  ): Promise<{ text: string; sessionUrl: string | null }> {
    const res = await fetch('/api/chat', {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ message: question, sessionId: sessionId ?? undefined, workflowId }),
      signal: handlers.signal,
    });
    if (!res.ok) {
      const err = (await res.json().catch(() => ({}))) as { error?: string };
      throw new Error(err.error || `Ask failed (${res.status})`);
    }
    const { runId, sessionId: sid } = (await res.json()) as { runId: string; sessionId: string };
    sessionId = sid;

    const stream = await fetch(`/api/runs/${runId}/events?after=0`, { signal: handlers.signal });
    if (!stream.ok || !stream.body) throw new Error('Could not connect to the answer stream');

    const reader = stream.body.getReader();
    const decoder = new TextDecoder();
    let buffer = '';
    let text = '';
    let failure: string | null = null;

    outer: while (true) {
      const { done, value } = await reader.read();
      if (done) break;
      buffer += decoder.decode(value, { stream: true });
      const lines = buffer.split('\n');
      buffer = lines.pop() ?? '';
      for (const line of lines) {
        if (!line.trim()) continue;
        let chunk: { type: string; content?: string; error?: string; toolName?: string; toolInput?: Record<string, unknown> };
        try {
          chunk = JSON.parse(line);
        } catch {
          continue;
        }
        if (chunk.type === 'text' && chunk.content) {
          text += chunk.content;
          handlers.onDelta?.(text);
        } else if (chunk.type === 'tool_use' && chunk.toolName) {
          handlers.onStatus?.(toolActivityLabel(chunk.toolName, chunk.toolInput));
        } else if (chunk.type === 'thinking') {
          handlers.onStatus?.('Thinking…');
        } else if (chunk.type === 'error') {
          failure = chunk.error ?? 'The analyst hit an error';
        } else if (chunk.type === 'done') {
          break outer;
        }
      }
    }
    reader.cancel().catch(() => {});

    if (failure && !text) throw new Error(failure);
    return { text, sessionUrl: `/workflows/${workflowId}/${sid}` };
  }

  return { ask, get sessionId() { return sessionId; } };
}
