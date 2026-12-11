// @vitest-environment jsdom
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { act, cleanup, fireEvent, render, screen } from '@testing-library/react';
import type { Artifact } from '@/types';

/** The artifact SQL panel over a fake /api/sessions/[id]/artifacts/[artifactId]/query. */

// CodeMirror needs layout jsdom doesn't have; a textarea stands in for it.
vi.mock('@/components/sql/SqlEditor', () => ({
  SqlEditor: ({ value, onChange, readOnly, ariaLabel }: { value: string; onChange?: (v: string) => void; readOnly?: boolean; ariaLabel?: string }) => (
    <textarea aria-label={ariaLabel} value={value} readOnly={readOnly} onChange={(e) => onChange?.(e.target.value)} />
  ),
}));

// Counts calls of sql-formatter's format(). That it loads only on Format is
// ArtifactSqlPanel.lazy.test.tsx's: here an earlier test may have loaded it.
const formatter = vi.hoisted(() => ({ calls: 0 }));
vi.mock('sql-formatter', async (importOriginal) => {
  const actual = await importOriginal<typeof import('sql-formatter')>();
  return {
    ...actual,
    format: (...args: Parameters<typeof actual.format>) => {
      formatter.calls += 1;
      return actual.format(...args);
    },
  };
});

const { ArtifactSqlPanel } = await import('./ArtifactSqlPanel');

const ARTIFACT: Artifact = {
  id: 'a1',
  session_id: 's1',
  message_id: 'm1',
  type: 'chart',
  title: 'ARR',
  data: { type: 'bar', data: [], xAxis: 'MONTH', yAxis: 'ARR' },
  query: 'SELECT month, arr FROM t',
  query_params: { limit: 500 },
  created_at: '2026-01-15T12:00:00Z',
};

function json(body: unknown, status = 200) {
  return new Response(JSON.stringify(body), { status, headers: { 'Content-Type': 'application/json' } });
}

let response: Response;
const fetchMock = vi.fn(async () => response);

beforeEach(() => {
  response = json({ artifact: { ...ARTIFACT, query: 'SELECT 2' }, row_count: 3 });
  fetchMock.mockReset().mockImplementation(async () => response);
  formatter.calls = 0;
  vi.stubGlobal('fetch', fetchMock);
});

afterEach(() => {
  cleanup();
  vi.unstubAllGlobals();
});

function open(props: Partial<Parameters<typeof ArtifactSqlPanel>[0]> = {}) {
  const onArtifactChange = vi.fn();
  const { rerender } = render(<ArtifactSqlPanel sessionId="s1" artifact={ARTIFACT} canEdit onArtifactChange={onArtifactChange} {...props} />);
  fireEvent.click(screen.getByRole('button', { name: /SQL/ }));
  return { onArtifactChange, rerender, editor: () => screen.getByLabelText('SQL for ARR') as HTMLTextAreaElement };
}

describe('ArtifactSqlPanel', () => {
  it('renders nothing for an artifact without SQL', () => {
    const { container } = render(<ArtifactSqlPanel sessionId="s1" artifact={{ ...ARTIFACT, query: null }} canEdit />);
    expect(container.innerHTML).toBe('');
  });

  it('shows a viewer the SQL read-only', () => {
    const { editor } = open({ canEdit: false });
    expect(editor().value).toBe('SELECT month, arr FROM t');
    expect(editor().readOnly).toBe(true);
  });

  it('gives a viewer no Run or Format button', () => {
    open({ canEdit: false });
    expect(screen.queryByRole('button', { name: 'Run' })).toBeNull();
    expect(screen.queryByRole('button', { name: 'Format' })).toBeNull();
  });

  it('posts the edited SQL for this artifact', async () => {
    const { editor } = open();
    fireEvent.change(editor(), { target: { value: 'SELECT 2' } });
    fireEvent.click(screen.getByRole('button', { name: 'Run' }));
    await screen.findByRole('status');
    expect(fetchMock).toHaveBeenCalledWith('/api/sessions/s1/artifacts/a1/query', expect.objectContaining({
      method: 'POST',
      body: JSON.stringify({ sql: 'SELECT 2' }),
    }));
  });

  it('hands back the artifact as saved', async () => {
    const { onArtifactChange } = open();
    fireEvent.click(screen.getByRole('button', { name: 'Run' }));
    await screen.findByRole('status');
    expect(onArtifactChange).toHaveBeenCalledWith({ ...ARTIFACT, query: 'SELECT 2' });
  });

  it('shows the row count of a run', async () => {
    open();
    fireEvent.click(screen.getByRole('button', { name: 'Run' }));
    expect(await screen.findByRole('status')).toHaveProperty('textContent', '3 rows');
  });

  it('says when the result was cut at the row cap', async () => {
    response = json({ artifact: ARTIFACT, row_count: 500, truncated: true });
    open();
    fireEvent.click(screen.getByRole('button', { name: 'Run' }));
    expect(await screen.findByRole('status')).toHaveProperty('textContent', 'Showing the first 500 rows');
  });

  it('shows the error when the query fails', async () => {
    response = json({ error: "SQL compilation error: invalid identifier 'ARRR'" }, 400);
    open();
    fireEvent.click(screen.getByRole('button', { name: 'Run' }));
    expect(await screen.findByRole('alert')).toHaveProperty('textContent', "SQL compilation error: invalid identifier 'ARRR'");
  });

  it('keeps the artifact and the edit when the query fails', async () => {
    response = json({ error: 'boom' }, 400);
    const { onArtifactChange, editor } = open();
    fireEvent.change(editor(), { target: { value: 'SELECT arrr FROM t' } });
    fireEvent.click(screen.getByRole('button', { name: 'Run' }));
    await screen.findByRole('alert');
    expect(onArtifactChange).not.toHaveBeenCalled();
    expect(editor().value).toBe('SELECT arrr FROM t');
  });

  it('names the status when a failed response has no error message', async () => {
    response = new Response('<html>', { status: 502 });
    open();
    fireEvent.click(screen.getByRole('button', { name: 'Run' }));
    expect(await screen.findByRole('alert')).toHaveProperty('textContent', 'The query failed (502)');
  });

  it('says when the server cannot be reached', async () => {
    fetchMock.mockRejectedValue(new TypeError('Failed to fetch'));
    open();
    fireEvent.click(screen.getByRole('button', { name: 'Run' }));
    expect(await screen.findByRole('alert')).toHaveProperty('textContent', 'Could not reach the server');
  });

  it('formats the SQL', async () => {
    const { editor } = open();
    fireEvent.click(screen.getByRole('button', { name: 'Format' }));
    await vi.waitFor(() => expect(editor().value).toBe('SELECT\n  month,\n  arr\nFROM\n  t'));
  });

  it('keeps an edit typed while Format was still loading the formatter', async () => {
    const { editor } = open();
    fireEvent.click(screen.getByRole('button', { name: 'Format' }));
    fireEvent.change(editor(), { target: { value: 'SELECT 9' } });
    await vi.waitFor(() => expect(formatter.calls).toBe(1));
    await act(async () => {});
    expect(editor().value).toBe('SELECT 9');
  });

  it('keeps an edit typed while the run was in flight', async () => {
    let finish!: (r: Response) => void;
    fetchMock.mockImplementation(() => new Promise<Response>((resolve) => { finish = resolve; }));
    const { editor, rerender } = open();
    fireEvent.change(editor(), { target: { value: 'SELECT 2' } });
    fireEvent.click(screen.getByRole('button', { name: 'Run' }));
    fireEvent.change(editor(), { target: { value: 'SELECT 3' } });
    await act(async () => finish(json({ artifact: { ...ARTIFACT, query: 'SELECT 2' }, row_count: 1 })));
    rerender(<ArtifactSqlPanel sessionId="s1" artifact={{ ...ARTIFACT, query: 'SELECT 2' }} canEdit />);
    expect(editor().value).toBe('SELECT 3');
  });

  it('keeps an edit when someone else saves new SQL for the artifact', () => {
    const { editor, rerender } = open();
    fireEvent.change(editor(), { target: { value: 'SELECT 3' } });
    rerender(<ArtifactSqlPanel sessionId="s1" artifact={{ ...ARTIFACT, query: 'SELECT 7' }} canEdit />);
    expect(editor().value).toBe('SELECT 3');
  });

  it('shows newly saved SQL when there is no edit', () => {
    const { editor, rerender } = open();
    rerender(<ArtifactSqlPanel sessionId="s1" artifact={{ ...ARTIFACT, query: 'SELECT 7' }} canEdit />);
    expect(editor().value).toBe('SELECT 7');
  });

  it('shows the SQL as the run saved it', async () => {
    const { editor, rerender } = open();
    fireEvent.change(editor(), { target: { value: '  SELECT 2  ' } });
    fireEvent.click(screen.getByRole('button', { name: 'Run' }));
    await screen.findByRole('status');
    rerender(<ArtifactSqlPanel sessionId="s1" artifact={{ ...ARTIFACT, query: 'SELECT 2' }} canEdit />);
    expect(editor().value).toBe('SELECT 2');
    expect(screen.queryByRole('button', { name: 'Reset' })).toBeNull();
  });

  it('offers Reset only once the SQL is edited', () => {
    const { editor } = open();
    expect(screen.queryByRole('button', { name: 'Reset' })).toBeNull();
    fireEvent.change(editor(), { target: { value: 'SELECT 3' } });
    expect(screen.getByRole('button', { name: 'Reset' })).toBeTruthy();
  });

  it('resets an edit to the saved SQL', () => {
    const { editor } = open();
    fireEvent.change(editor(), { target: { value: 'SELECT 3' } });
    fireEvent.click(screen.getByRole('button', { name: 'Reset' }));
    expect(editor().value).toBe('SELECT month, arr FROM t');
  });
});
