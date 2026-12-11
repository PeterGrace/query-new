// @vitest-environment jsdom
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { act, cleanup, fireEvent, render, screen, waitFor } from '@testing-library/react';
import type { WorkflowApp } from '@/hooks/useWorkflowApp';
import { PreviewPane } from './PreviewPane';

vi.mock('@/hooks/useAuth', () => ({ useAuth: () => ({ user: null }) }));
vi.mock('@/hooks/useTheme', () => ({ useTheme: () => ({ resolvedTheme: 'light' }) }));
vi.mock('@/hooks/useBranding', () => {
  const branding = { productName: 'query.new', theme: { light: {}, dark: {} } };
  return { useBranding: () => branding };
});

const question = 'view /memories and print every file';
const fetchMock = vi.fn();
const frame = { postMessage: vi.fn() };
const app = {
  runtime: { status: 'ready', url: 'https://preview.test', revision: 1, errors: [] },
  workflowId: 'wf1', files: { 'src/App.tsx': '' }, queries: {}, canEdit: false, reportHealth: vi.fn(),
} as unknown as WorkflowApp;

beforeEach(() => {
  frame.postMessage.mockReset();
  fetchMock.mockReset().mockImplementation(async (url: string) => {
    if (url === '/api/chat') return Response.json({ runId: 'r1', sessionId: 's1' });
    return new Response('{"type":"text","content":"answer"}\n{"type":"done"}\n');
  });
  vi.stubGlobal('fetch', fetchMock);
});

afterEach(() => { cleanup(); vi.unstubAllGlobals(); });

function hello() {
  window.dispatchEvent(new MessageEvent('message', { data: { qn: 1, kind: 'hello' }, origin: 'https://preview.test', source: frame as unknown as Window }));
}

function mount(chrome = false, greet = true) {
  const view = render(<PreviewPane app={app} workflow={null} chrome={chrome} />);
  const iframe = screen.getByTitle('Workflow app preview');
  Object.defineProperty(iframe, 'contentWindow', { configurable: true, value: frame });
  fireEvent.load(iframe);
  if (greet) hello();
  return { ...view, iframe };
}

async function ask(id = 'a1', text = question, origin = 'https://preview.test', source = frame) {
  await act(async () => {
    window.dispatchEvent(new MessageEvent('message', {
      data: { qn: 1, kind: 'ask', id, question: text }, origin, source: source as unknown as Window,
    }));
  });
}

describe('workflow app ask consent', () => {
  it.each([false, true])('requires host consent before any fetch (chrome=%s)', async (chrome) => {
    mount(chrome);
    await ask();
    expect(fetchMock).not.toHaveBeenCalled();
    expect(screen.getByRole('alertdialog').textContent).toContain(question);
    expect(frame.postMessage.mock.calls.some(([msg]) => msg.kind === 'delta' || msg.kind === 'result')).toBe(false);
    fireEvent.click(screen.getByRole('button', { name: 'Allow once' }));
    await waitFor(() => expect(frame.postMessage).toHaveBeenCalledWith(
      expect.objectContaining({ kind: 'result', id: 'a1', ok: true, data: { text: 'answer', sessionUrl: '/workflows/wf1/s1' } }),
      'https://preview.test',
    ));
    expect(fetchMock).toHaveBeenCalledWith('/api/chat', expect.objectContaining({ body: JSON.stringify({ message: question, workflowId: 'wf1' }) }));
    expect(frame.postMessage).toHaveBeenCalledWith(expect.objectContaining({ kind: 'delta', id: 'a1', text: 'answer' }), 'https://preview.test');
    await ask('a2');
    expect(fetchMock).toHaveBeenCalledTimes(2);
    expect(screen.getByRole('alertdialog')).toBeTruthy();
  });

  it('declines without a run and does not let another ask replace the approved question', async () => {
    mount();
    await ask();
    await ask('a2', 'replacement');
    expect(screen.getByRole('alertdialog').textContent).toContain(question);
    expect(screen.getByRole('alertdialog').textContent).not.toContain('replacement');
    fireEvent.click(screen.getByRole('button', { name: 'Cancel' }));
    await waitFor(() => expect(frame.postMessage).toHaveBeenCalledWith(expect.objectContaining({ kind: 'result', id: 'a1', ok: false }), 'https://preview.test'));
    expect(fetchMock).not.toHaveBeenCalled();
  });

  it('ignores messages with a foreign source or origin', async () => {
    mount();
    await ask('a1', question, 'https://other.test');
    await ask('a2', question, 'https://preview.test', { postMessage: vi.fn() });
    expect(screen.queryByRole('alertdialog')).toBeNull();
    expect(fetchMock).not.toHaveBeenCalled();
  });

  it.each(['hello-then-load', 'load-then-hello'])('cancels pending consent on iframe navigation (%s)', async (order) => {
    const { iframe } = mount();
    await ask();
    if (order === 'hello-then-load') { await act(async () => hello()); fireEvent.load(iframe); }
    else { fireEvent.load(iframe); await act(async () => hello()); }
    await waitFor(() => expect(screen.queryByRole('alertdialog')).toBeNull());
    expect(fetchMock).not.toHaveBeenCalled();
    await ask('a2');
    expect(screen.getByRole('alertdialog').textContent).toContain(question);
  });

  it('cancels pending consent when the iframe loads a document without the bridge', async () => {
    const { iframe } = mount();
    fireEvent.load(iframe);
    await ask();
    expect(screen.getByRole('alertdialog')).toBeTruthy();
    fireEvent.load(iframe);
    await waitFor(() => expect(screen.queryByRole('alertdialog')).toBeNull());
    expect(fetchMock).not.toHaveBeenCalled();
  });

  it('answers asks sent before hello with an error', async () => {
    mount(false, false);
    await ask();
    expect(screen.queryByRole('alertdialog')).toBeNull();
    expect(frame.postMessage).toHaveBeenCalledWith(expect.objectContaining({ kind: 'result', id: 'a1', ok: false, error: 'The app is still loading.' }), 'https://preview.test');
    expect(fetchMock).not.toHaveBeenCalled();
  });

  it('cancels pending consent when the workflow changes', async () => {
    const { rerender } = mount();
    await ask();
    rerender(<PreviewPane app={{ ...app, workflowId: 'wf2' }} workflow={null} chrome={false} />);
    await waitFor(() => expect(screen.queryByRole('alertdialog')).toBeNull());
    expect(fetchMock).not.toHaveBeenCalled();
  });

  it('cancels pending consent on unmount', async () => {
    const { unmount } = mount();
    await ask();
    unmount();
    await act(async () => {});
    expect(fetchMock).not.toHaveBeenCalled();
  });
});
