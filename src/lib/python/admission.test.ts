import { EventEmitter } from 'node:events';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { createPythonRunner, runPython, runPythonWithPlots } from './runner';

// Exercise scheduling without executing Python, loading wheels or using the network.
const workers = vi.hoisted(() => [] as Array<{
  emit: (event: string, message: unknown) => boolean;
  sent: Array<{ id: string; code: string }>;
  terminate: ReturnType<typeof vi.fn>;
}>);
vi.mock('node:worker_threads', () => ({
  Worker: class extends EventEmitter {
    sent: Array<{ id: string; code: string }> = [];
    terminate = vi.fn(async () => 0);
    constructor() { super(); workers.push(this); }
    postMessage(message: { id: string; code: string }) { this.sent.push(message); }
  },
}));

const flush = () => vi.advanceTimersByTimeAsync(0);
// A worker runs at most one script, so each dispatch boots the latest spawn.
const ready = () => workers.at(-1)!.emit('message', { type: 'ready' });
const sent = () => workers.flatMap((w) => w.sent.map((m) => m.code));
function finish(index = workers.map((w) => w.sent.length > 0).lastIndexOf(true), error: string | null = null) {
  const worker = workers[index];
  const message = worker.sent.at(-1)!;
  worker.emit('message', { type: 'done', id: message.id, result: error ? null : 1, error, duration_ms: 1 });
}

beforeEach(() => { vi.useFakeTimers(); workers.length = 0; });
afterEach(() => { vi.clearAllTimers(); vi.useRealTimers(); });

describe.each([false, true])('Python admission (capturePlots=%s)', (capturePlots) => {
  it('caps each tenant at two outstanding jobs, including boot, and rotates tenants', async () => {
    const runner = createPythonRunner({ packages: [], timeoutMs: 2000, capturePlots });
    const a1 = runner.run('A1', undefined, 'A');
    const a2 = runner.run('A2', undefined, 'A');
    const a3 = runner.run('A3', undefined, 'A');
    const b = runner.run('B', undefined, 'B');
    let refused: unknown;
    void a3.then((result) => { refused = result; });
    await flush();
    expect(refused).toMatchObject({ result: null, error: expect.stringContaining('tenant limit') });
    workers[0].emit('message', { type: 'ready' });
    await flush();
    expect(sent()).toEqual(['A1']);
    finish(); await a1; await flush(); ready(); await flush();
    expect(sent()).toEqual(['A1', 'B']);
    finish(); await b; await flush(); ready(); await flush();
    finish(); await a2;
    const again = runner.run('A4', undefined, 'A');
    await flush(); ready(); await flush(); finish();
    await expect(again).resolves.toMatchObject({ error: null, result: 1 });
    expect(sent()).toEqual(['A1', 'B', 'A2', 'A4']);
    // No interpreter that ran user code is reused, and each is terminated.
    for (const w of workers.filter((w) => w.sent.length)) {
      expect(w.sent).toHaveLength(1);
      expect(w.terminate).toHaveBeenCalled();
    }
    await runner.dispose();
  });

  it('bounds the total outstanding jobs across tenants', async () => {
    const runner = createPythonRunner({ packages: [], timeoutMs: 2000, capturePlots });
    const jobs = Array.from({ length: 32 }, (_, i) => runner.run(String(i), undefined, String(i)));
    await expect(runner.run('overflow', undefined, 'other')).resolves.toMatchObject({ error: expect.stringContaining('capacity reached') });
    await vi.advanceTimersByTimeAsync(2000);
    workers[0].emit('message', { type: 'boot-failed', error: 'test boot failure' });
    await Promise.all(jobs);
    // Failed boot and expired entries release global capacity.
    const retry = runner.run('retry', undefined, 'other');
    workers.at(-1)!.emit('message', { type: 'boot-failed', error: 'retry boot' });
    await expect(retry).resolves.toMatchObject({ error: expect.stringContaining('retry boot') });
    await runner.dispose();
  });

  it('expires waiting jobs during boot, removes their code, and releases tenant slots', async () => {
    const runner = createPythonRunner({ packages: [], timeoutMs: 2000, capturePlots });
    const active = runner.run('active', undefined, 'A');
    const expired = runner.run('must not execute', undefined, 'B');
    await vi.advanceTimersByTimeAsync(2000);
    await expect(expired).resolves.toMatchObject({ error: 'Python queue wait timed out after 2000ms.', duration_ms: 2000 });
    const retry = runner.run('retry', undefined, 'B');
    workers[0].emit('message', { type: 'ready' });
    await expect(active).resolves.toMatchObject({ error: 'Python queue wait timed out after 2000ms.' });
    await flush();
    expect(workers[0].sent.map((m) => m.code)).toEqual(['retry']);
    finish(); await retry;
    await runner.dispose();
  });

  it('expires a dispatched job during boot without posting its code', async () => {
    const runner = createPythonRunner({ packages: [], timeoutMs: 2000, capturePlots });
    const expired = runner.run('must not execute', undefined, 'A');
    await vi.advanceTimersByTimeAsync(2000);
    await expect(expired).resolves.toMatchObject({ error: 'Python queue wait timed out after 2000ms.', duration_ms: 2000 });
    workers[0].emit('message', { type: 'ready' });
    await flush();
    expect(workers[0].sent).toEqual([]);
    const retry = runner.run('retry', undefined, 'A');
    await flush();
    expect(workers[0].sent.map((m) => m.code)).toEqual(['retry']);
    finish();
    await retry;
    await runner.dispose();
  });

  it('expires queued work while an execution times out and reboots for later work', async () => {
    const runner = createPythonRunner({ packages: [], timeoutMs: 2000, capturePlots });
    const active = runner.run('loop', undefined, 'A');
    workers[0].emit('message', { type: 'ready' });
    await flush();
    const waiting = runner.run('expired', undefined, 'B');
    await vi.advanceTimersByTimeAsync(2000);
    await expect(active).resolves.toMatchObject({ error: 'Python execution timed out after 2000ms and was terminated.' });
    await expect(waiting).resolves.toMatchObject({ error: 'Python queue wait timed out after 2000ms.' });
    const next = runner.run('result = 1', undefined, 'B');
    workers.at(-1)!.emit('message', { type: 'ready' });
    await flush(); finish(workers.length - 1);
    await expect(next).resolves.toMatchObject({ result: 1, error: null });
    await runner.dispose();
  });

  it('checks the deadline even before an overdue queue timer fires', async () => {
    const runner = createPythonRunner({ packages: [], timeoutMs: 2000, capturePlots });
    const active = runner.run('active', undefined, 'A');
    workers[0].emit('message', { type: 'ready' });
    await flush();
    const waiting = runner.run('expired', undefined, 'B');
    vi.setSystemTime(Date.now() + 2001);
    finish();
    await active;
    await expect(waiting).resolves.toMatchObject({ error: 'Python queue wait timed out after 2000ms.' });
    expect(sent()).toEqual(['active']);
    await runner.dispose();
  });

  it('rotates three tenants and preserves each tenant FIFO', async () => {
    const runner = createPythonRunner({ packages: [], capturePlots });
    const jobs = ['A1', 'A2', 'B1', 'B2', 'C1', 'C2'].map((code) => runner.run(code, undefined, code[0]));
    workers[0].emit('message', { type: 'ready' });
    await flush();
    for (let i = 0; i < 6; i++) { finish(); await flush(); ready(); await flush(); }
    await Promise.all(jobs);
    expect(sent()).toEqual(['A1', 'B1', 'C1', 'A2', 'B2', 'C2']);
    expect(workers.every((w) => w.sent.length <= 1)).toBe(true);
    await runner.dispose();
  });

  it('puts calls without a tenant in a single bounded bucket', async () => {
    const runner = createPythonRunner({ packages: [], capturePlots });
    const first = runner.run('first');
    const second = runner.run('second');
    await expect(runner.run('third')).resolves.toMatchObject({ error: expect.stringContaining('tenant limit') });
    workers[0].emit('message', { type: 'ready' });
    await flush(); finish(); await first; await flush(); ready(); await flush(); finish(); await second;
    await runner.dispose();
  });
});

it.each([runPython, runPythonWithPlots])('forwards tenant identity through the process-wide entry point %#', async (run) => {
  const a1 = run('A1', undefined, 'A');
  const a2 = run('A2', undefined, 'A');
  await expect(run('A3', undefined, 'A')).resolves.toMatchObject({ error: expect.stringContaining('tenant limit') });
  const b = run('B', undefined, 'B');
  workers[0].emit('message', { type: 'ready' });
  await flush(); finish(); await a1; await flush(); ready(); await flush();
  finish(); await b; await flush(); ready(); await flush(); finish(); await a2;
});
