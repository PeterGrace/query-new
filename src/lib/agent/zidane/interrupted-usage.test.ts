import { beforeEach, describe, expect, it, vi } from 'vitest';
import { anthropic, createAgent, createSpawnTool, type Provider, type StreamCallbacks, type TurnResult } from 'zidane';
import { accountInterruptedUsage, withSubagentUsage } from './interrupted-usage';

const record = vi.hoisted(() => vi.fn(async (_row: unknown) => {}));
vi.mock('@/lib/db/usage-recorder', () => ({ recordClaudeCall: record }));

const base = { userId: 'user-test', runId: 'run-test', orgId: 'org-test' };
const result: TurnResult = {
  assistantMessage: { role: 'assistant', content: [{ type: 'text', text: 'done' }] },
  text: 'done', toolCalls: [], done: true, usage: { input: 10, output: 1, finishReason: 'stop' },
};
const provider = (stream: Provider['stream']): Provider => ({ ...anthropic({ apiKey: 'test-key' }), stream });

beforeEach(() => record.mockClear());

describe('interrupted provider usage', () => {
  it.each([false, true])('records live prompt and cache usage on abort (child=%s)', async (child) => {
    const controller = new AbortController();
    let ready!: () => void;
    const started = new Promise<void>((resolve) => { ready = resolve; });
    const wrapped = accountInterruptedUsage(provider(async (options, callbacks) => {
      callbacks.onUsage?.({ inputTokens: 100000, cacheRead: 2000, cacheCreation: 3000 });
      callbacks.onText('abcdefgh');
      ready();
      return new Promise<never>((_resolve, reject) => {
        options.signal?.addEventListener('abort', () => reject(new DOMException('Aborted', 'AbortError')), { once: true });
      });
    }), base);
    const agent = createAgent({ provider: wrapped, system: 'test' });
    const settled = vi.fn();
    const work = () => agent.run({
      prompt: 'go', signal: controller.signal,
      hooks: { 'turn:after': (h) => { settled(h.usage); } },
    });
    const running = (child ? withSubagentUsage(work) : work()).catch(() => {});
    try {
      await started;
      controller.abort();
      await running;
      expect(settled).toHaveBeenCalledWith(expect.objectContaining({ input: 0, output: 0 }));
      expect(record).toHaveBeenCalledExactlyOnceWith({
        ...base, source: child ? 'subagent' : 'main', model: expect.any(String),
        usage: { input_tokens: 100000, output_tokens: 2, cache_creation_input_tokens: 3000, cache_read_input_tokens: 2000 },
      });
    } finally {
      await agent.destroy();
    }
  });

  it('inherits accounting through a real spawned child', async () => {
    const controller = new AbortController();
    let ready!: () => void;
    const started = new Promise<void>((resolve) => { ready = resolve; });
    let requests = 0;
    const wrapped = accountInterruptedUsage(provider(async (options, callbacks) => {
      if (requests++ === 0) return {
        ...result, done: false, text: '',
        assistantMessage: { role: 'assistant', content: [{ type: 'tool_call', id: 'sp1', name: 'spawn', input: { task: 'go' } }] },
        toolCalls: [{ id: 'sp1', name: 'spawn', input: { task: 'go' } }],
        usage: { input: 10, output: 1, finishReason: 'tool-calls' },
      };
      callbacks.onUsage?.({ inputTokens: 100000, outputTokens: 5 });
      ready();
      return new Promise<never>((_resolve, reject) => {
        options.signal?.addEventListener('abort', () => reject(new DOMException('Aborted', 'AbortError')), { once: true });
      });
    }), base);
    const spawn = createSpawnTool({ preset: { tools: {} } });
    const agent = createAgent({
      provider: wrapped, system: 'test',
      tools: { spawn: { ...spawn, execute: (input, ctx) => withSubagentUsage(() => spawn.execute(input, ctx)) } },
    });
    const childSettled = vi.fn();
    const running = agent.run({
      prompt: 'go', signal: controller.signal,
      hooks: { 'child:turn:after': (h) => { childSettled(h.usage); } },
    }).catch(() => {});
    try {
      await started;
      controller.abort();
      await running;
      expect(record).toHaveBeenCalledExactlyOnceWith(expect.objectContaining({
        ...base, source: 'subagent', usage: expect.objectContaining({ input_tokens: 100000, output_tokens: 5 }),
      }));
      expect(childSettled).toHaveBeenCalledWith(expect.objectContaining({ input: 0, output: 0 }));
    } finally {
      await agent.destroy();
    }
  });

  it('records on abort before the provider settles and does not record twice', async () => {
    const controller = new AbortController();
    let ready!: () => void;
    const started = new Promise<void>((resolve) => { ready = resolve; });
    let rejectStream!: (error: Error) => void;
    const wrapped = accountInterruptedUsage(provider(async (_options, callbacks) => {
      callbacks.onUsage?.({ inputTokens: 100000 });
      ready();
      return new Promise<never>((_resolve, reject) => { rejectStream = reject; });
    }), base);
    const agent = createAgent({ provider: wrapped, system: 'test' });
    const running = agent.run({ prompt: 'go', signal: controller.signal }).catch(() => {});
    try {
      await started;
      controller.abort();
      await Promise.resolve();
      expect(record).toHaveBeenCalledExactlyOnceWith(expect.objectContaining({
        ...base, usage: expect.objectContaining({ input_tokens: 100000 }),
      }));
      rejectStream(new DOMException('Aborted', 'AbortError'));
      await running;
      expect(record).toHaveBeenCalledTimes(1);
    } finally {
      await agent.destroy();
    }
  });

  it('records once when the provider resolves after abort', async () => {
    const controller = new AbortController();
    let ready!: () => void;
    const started = new Promise<void>((resolve) => { ready = resolve; });
    let resolveStream!: (value: TurnResult) => void;
    const wrapped = accountInterruptedUsage(provider(async (_options, callbacks) => {
      callbacks.onUsage?.({ inputTokens: 100000 });
      ready();
      return new Promise<TurnResult>((resolve) => { resolveStream = resolve; });
    }), base);
    const agent = createAgent({ provider: wrapped, system: 'test' });
    const settled = vi.fn();
    const running = agent.run({
      prompt: 'go', signal: controller.signal,
      hooks: { 'turn:after': (h) => { settled(h.usage); } },
    }).catch(() => {});
    try {
      await started;
      controller.abort();
      await Promise.resolve();
      resolveStream({ ...result, usage: { input: 100000, output: 50, finishReason: 'stop' } });
      await running;
      expect(record).toHaveBeenCalledTimes(1);
      expect(record).toHaveBeenCalledWith(expect.objectContaining({
        usage: expect.objectContaining({ input_tokens: 100000 }),
      }));
      // turn:after records from this usage in run.ts; it must not count the request again.
      expect(settled).toHaveBeenCalledWith(expect.objectContaining({ input: 0, output: 0 }));
    } finally {
      await agent.destroy();
    }
  });

  it('does not duplicate successful turn accounting', async () => {
    const wrapped = accountInterruptedUsage(provider(async (_options, callbacks) => {
      callbacks.onUsage?.({ inputTokens: 10 });
      return result;
    }), base);
    const agent = createAgent({ provider: wrapped, system: 'test' });
    const settled = vi.fn();
    try {
      await agent.run({ prompt: 'go', hooks: { 'turn:after': (h) => { settled(h.usage); } } });
      expect(record).not.toHaveBeenCalled();
      expect(settled).toHaveBeenCalledExactlyOnceWith(expect.objectContaining({ input: 10, output: 1 }));
    } finally {
      await agent.destroy();
    }
  });

  it('isolates concurrent requests, preserves reported output and rethrows the error', async () => {
    const error = new Error('stream failed');
    const wrapped = accountInterruptedUsage(provider(async (options, callbacks) => {
      callbacks.onUsage?.({ inputTokens: options.model === 'a' ? 100000 : 7, cacheRead: 9 });
      callbacks.onUsage?.({ outputTokens: 12 });
      callbacks.onText('abcdefgh');
      throw error;
    }), base);
    const callbacks: StreamCallbacks = { onText: vi.fn(), onThinking: vi.fn(), onUsage: vi.fn() };
    const request = (model: string) => wrapped.stream({ model, system: '', tools: [], messages: [] }, callbacks);
    await expect(Promise.all([request('a'), withSubagentUsage(() => request('b'))])).rejects.toBe(error);
    expect(record.mock.calls.map(([row]) => row)).toEqual([
      { ...base, source: 'main', model: 'a', usage: { input_tokens: 100000, output_tokens: 14, cache_creation_input_tokens: 0, cache_read_input_tokens: 9 } },
      { ...base, source: 'subagent', model: 'b', usage: { input_tokens: 7, output_tokens: 14, cache_creation_input_tokens: 0, cache_read_input_tokens: 9 } },
    ]);
    expect(callbacks.onText).toHaveBeenCalledTimes(2);
    expect(callbacks.onUsage).toHaveBeenCalledTimes(4);
  });
});
