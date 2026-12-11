import { afterEach, describe, expect, it, vi } from 'vitest';
import type { SessionTurn } from 'zidane';
import { captureTranscript, createTranscriptRecorder } from './run-transcript';

const turn = (role: SessionTurn['role'], text: string): SessionTurn => ({ id: text, role, content: [{ type: 'text', text }], createdAt: 0 });
const run = { requestedModel: 'claude-opus-5-5', provider: 'bedrock' };

describe('createTranscriptRecorder', () => {
  it('keeps the system prompt, tools and model of the last request', () => {
    const recorder = createTranscriptRecorder();
    recorder.request({ model: 'm1', system: 'first', tools: [{ name: 'a' }] });
    recorder.request({ model: 'us.anthropic.m2', system: 'second', tools: [{ name: 'b' }] });
    const t = recorder.finish({ ...run, turns: [] });
    expect(t).toMatchObject({ model: 'us.anthropic.m2', system: 'second', tools: [{ name: 'b' }], requestedModel: 'claude-opus-5-5', provider: 'bedrock' });
  });

  it('reports no system prompt or model when the run never reached a request', () => {
    const t = createTranscriptRecorder().finish({ ...run, turns: [] });
    expect(t).toMatchObject({ model: null, system: null, tools: [], turns: [], subagents: [] });
  });

  it('groups sub-agent turns by spawn, in order', () => {
    const recorder = createTranscriptRecorder();
    recorder.childTurn('c1', 1, turn('assistant', 'c1 first'));
    recorder.childTurn('c2', 1, turn('assistant', 'c2 only'));
    recorder.childTurn('c1', 1, turn('assistant', 'c1 second'));
    const { subagents } = recorder.finish({ ...run, turns: [] });
    expect(subagents.map((s) => [s.childId, s.turns.map((t) => t.id)])).toEqual([
      ['c1', ['c1 first', 'c1 second']],
      ['c2', ['c2 only']],
    ]);
  });

  it('returns a copy that later changes to the session do not reach', () => {
    const turns = [turn('user', 'question')];
    const t = createTranscriptRecorder().finish({ ...run, turns });
    turns.push(turn('assistant', 'later'));
    (turns[0].content[0] as { text: string }).text = 'edited';
    expect(t.turns).toEqual([turn('user', 'question')]);
  });
});

describe('captureTranscript', () => {
  afterEach(() => {
    vi.restoreAllMocks();
  });

  it('records nothing for a run whose caller set no onTranscript', () => {
    expect(captureTranscript(undefined, 'run-1')).toBeNull();
  });

  it('hands the caller the transcript of what the hooks recorded', () => {
    const onTranscript = vi.fn();
    const capture = captureTranscript(onTranscript, 'run-1')!;
    capture.request({ model: 'm', system: 'prompt', tools: [] });
    capture.handOver({ ...run, turns: [turn('user', 'question')] });
    expect(onTranscript).toHaveBeenCalledOnce();
    expect(onTranscript.mock.calls[0][0]).toMatchObject({ model: 'm', system: 'prompt', turns: [turn('user', 'question')] });
  });

  it('logs instead of throwing when the caller fails, so the run goes on', () => {
    const error = vi.spyOn(console, 'error').mockImplementation(() => {});
    const capture = captureTranscript(() => {
      throw new Error('disk full');
    }, 'run-1')!;
    expect(() => capture.handOver({ ...run, turns: [] })).not.toThrow();
    expect(String(error.mock.calls[0][0])).toContain('Failed to hand over the transcript for run run-1');
  });
});
