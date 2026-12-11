// @vitest-environment jsdom
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { act, cleanup, fireEvent, render, screen } from '@testing-library/react';
import type { DashboardVersionDiffResponse } from '@/lib/dashboard/version-diff';
import { DashboardVersionChanges } from './DashboardVersionChanges';

const SQL_CHANGE: DashboardVersionDiffResponse = {
  against: { id: 'v3', version_number: 3 },
  diff: {
    dashboard: [],
    widgets: [{
      id: 'w1', title: 'Users', type: 'kpi', status: 'changed',
      fields: [{
        key: 'sql', label: 'SQL', added: 1, removed: 1,
        hunks: [{ oldStart: 1, oldLines: 1, newStart: 1, newLines: 1, lines: [{ kind: 'remove', text: 'select 3' }, { kind: 'add', text: 'select 5' }] }],
      }],
    }],
  },
};
const NO_CHANGES: DashboardVersionDiffResponse = { against: null, diff: { dashboard: [], widgets: [] } };

let responses: Record<string, { status: number; body: string }>;
let fetchMock: ReturnType<typeof mockFetch>;
const json = (status: number, body: unknown) => ({ status, body: JSON.stringify(body) });

function mockFetch() {
  return vi.fn(async (url: string) => {
    const against = new URL(url, 'http://localhost').searchParams.get('against') ?? '';
    const r = responses[against];
    return new Response(r.body, { status: r.status });
  });
}

beforeEach(() => {
  responses = { previous: json(200, SQL_CHANGE), current: json(200, NO_CHANGES) };
  fetchMock = mockFetch();
  vi.stubGlobal('fetch', fetchMock);
});

afterEach(() => {
  cleanup();
  vi.unstubAllGlobals();
});

function renderChanges() {
  return render(<DashboardVersionChanges dashboardId="d1" versionId="v5" versionNumber={5} />);
}

describe('DashboardVersionChanges', () => {
  it('asks for the diff against the version before it by default', async () => {
    renderChanges();
    await screen.findByText('What version 5 changed from version 3.');
    expect(fetchMock).toHaveBeenCalledWith('/api/dashboards/d1/versions/v5/diff?against=previous');
  });

  it('shows what the version changed from the one before it', async () => {
    renderChanges();
    expect(await screen.findByText('What version 5 changed from version 3.')).toBeTruthy();
    const widget = screen.getByRole('group', { name: 'Users' });
    expect(widget.textContent).toContain('Changed');
    expect(widget.textContent).toContain('-select 3');
    expect(widget.textContent).toContain('+select 5');
  });

  it('compares with the current dashboard when asked', async () => {
    renderChanges();
    await screen.findByText('What version 5 changed from version 3.');
    fireEvent.change(screen.getByRole('combobox'), { target: { value: 'current' } });
    expect(await screen.findByText('What restoring version 5 would change in the current dashboard.')).toBeTruthy();
    expect(screen.getByText('No differences.')).toBeTruthy();
  });

  it('keeps the newer comparison when the older one answers late', async () => {
    let answerPrevious!: (res: Response) => void;
    fetchMock.mockImplementationOnce(() => new Promise<Response>((resolve) => { answerPrevious = resolve; }));
    renderChanges();
    fireEvent.change(screen.getByRole('combobox'), { target: { value: 'current' } });
    expect(await screen.findByText('No differences.')).toBeTruthy();

    // The component reads res.ok right after parsing and decides synchronously
    // whether to keep the answer, so once ok is read that decision is made.
    let okRead!: () => void;
    const decided = new Promise<void>((resolve) => { okRead = resolve; });
    const late = { json: async () => SQL_CHANGE, get ok() { okRead(); return true; } };
    await act(async () => {
      answerPrevious(late as unknown as Response);
      await decided;
    });

    expect(screen.getByText('What restoring version 5 would change in the current dashboard.')).toBeTruthy();
    expect(screen.getByText('No differences.')).toBeTruthy();
    expect(screen.queryByText('What version 5 changed from version 3.')).toBeNull();
  });

  it('says when the version is the oldest kept', async () => {
    responses.previous = json(200, NO_CHANGES);
    renderChanges();
    expect(await screen.findByText('Version 5 is the oldest kept: everything in it is new.')).toBeTruthy();
  });

  it("shows the server's error", async () => {
    responses.previous = json(403, { error: 'Forbidden' });
    renderChanges();
    expect((await screen.findByRole('alert')).textContent).toBe('Forbidden');
  });

  it('shows a generic error when the failed answer is not JSON', async () => {
    responses.previous = { status: 502, body: 'Bad Gateway' };
    renderChanges();
    expect((await screen.findByRole('alert')).textContent).toBe('Could not load the changes');
  });
});
