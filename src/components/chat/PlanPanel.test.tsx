// @vitest-environment jsdom
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { cleanup, fireEvent, render, screen, waitFor, within } from '@testing-library/react';
import type { SessionPlan } from '@/lib/plans/types';
import { PlanPanel, messageLinkTargets } from './PlanPanel';

const plan = (over: Partial<SessionPlan> = {}): SessionPlan => ({
  id: 'p1',
  sessionId: 'sess-1',
  purpose: 'Why did ARR dip in October?',
  steps: [
    { id: 's1', title: 'Find the ARR tables', status: 'done', note: 'fact_arr_daily', artifactIds: ['a1'], messageId: 'm1' },
    { id: 's2', title: 'Trend by region', status: 'in_progress' },
    { id: 's3', title: 'Break down by plan', status: 'pending' },
    { id: 's4', title: 'Check refunds', status: 'skipped' },
  ],
  version: 4,
  updatedBy: 'agent',
  updatedAt: '2026-11-13T00:00:00.000Z',
  ...over,
});

beforeEach(() => localStorage.clear());
afterEach(cleanup);

describe('PlanPanel', () => {
  it('shows the purpose, progress and each step with its status', () => {
    render(<PlanPanel plan={plan()} canEdit={false} />);
    expect(screen.getByText('Why did ARR dip in October?')).toBeTruthy();
    expect(screen.getByLabelText('2 of 4 steps done')).toBeTruthy();
    const steps = within(screen.getByRole('list', { name: 'Plan steps' })).getAllByRole('listitem');
    expect(steps.map((s) => s.getAttribute('data-status'))).toEqual(['done', 'in_progress', 'pending', 'skipped']);
    expect(steps[0].textContent).toContain('Done: ');
    expect(steps[1].textContent).toContain('In progress: ');
    expect(steps[1].querySelector('.animate-spin')).not.toBeNull();
    expect(screen.getByText('fact_arr_daily')).toBeTruthy();
  });

  it('links a step to its artifacts and its answer', () => {
    const onOpenArtifact = vi.fn();
    const onOpenMessage = vi.fn();
    render(
      <PlanPanel
        plan={plan()}
        canEdit={false}
        onOpenArtifact={onOpenArtifact}
        onOpenMessage={onOpenMessage}
        artifactTitles={{ a1: 'ARR by day' }}
      />,
    );
    fireEvent.click(screen.getByRole('button', { name: 'ARR by day' }));
    expect(onOpenArtifact).toHaveBeenCalledWith('a1');
    fireEvent.click(screen.getByRole('button', { name: 'Go to answer' }));
    expect(onOpenMessage).toHaveBeenCalledWith('m1');
  });

  it('collapses, and remembers it for the session', () => {
    const { unmount } = render(<PlanPanel plan={plan()} canEdit={false} />);
    const toggle = screen.getByRole('button', { expanded: true });
    fireEvent.click(toggle);
    expect(screen.queryByRole('list', { name: 'Plan steps' })).toBeNull();
    // Collapsed, it shows the step in progress.
    expect(screen.getByText('Trend by region')).toBeTruthy();
    unmount();
    render(<PlanPanel plan={plan()} canEdit={false} />);
    expect(screen.getByRole('button', { expanded: false })).toBeTruthy();
    cleanup();
    render(<PlanPanel plan={plan({ sessionId: 'sess-2' })} canEdit={false} />);
    expect(screen.getByRole('button', { expanded: true })).toBeTruthy();
  });

  it('is read-only for viewers', () => {
    render(<PlanPanel plan={plan()} canEdit={false} onSave={vi.fn()} />);
    expect(screen.queryByRole('button', { name: 'Edit' })).toBeNull();
  });

  it('lets an editor rename, reorder, skip, add and remove steps, and saves them in one PATCH', async () => {
    const onSave = vi.fn(async () => ({ ok: true as const }));
    render(<PlanPanel plan={plan()} canEdit onSave={onSave} />);
    fireEvent.click(screen.getByRole('button', { name: 'Edit' }));

    fireEvent.change(screen.getByLabelText('Purpose'), { target: { value: 'Why did ARR dip in EMEA?' } });
    fireEvent.change(screen.getByLabelText('Step 2 title'), { target: { value: 'Trend by region, weekly' } });
    fireEvent.click(screen.getByRole('button', { name: 'Move step 3 up' }));
    fireEvent.click(screen.getByRole('button', { name: 'Skip step 2' }));
    fireEvent.click(screen.getByRole('button', { name: 'Remove step 4' }));
    fireEvent.click(screen.getByRole('button', { name: 'Add step' }));
    fireEvent.change(screen.getByLabelText('Step 4 title'), { target: { value: 'Compare to Q3' } });
    fireEvent.click(screen.getByRole('button', { name: 'Save plan' }));

    await waitFor(() => expect(onSave).toHaveBeenCalledTimes(1));
    // A status goes back only for a step the user changed.
    expect(onSave).toHaveBeenCalledWith({
      version: 4,
      purpose: 'Why did ARR dip in EMEA?',
      steps: [
        { id: 's1', title: 'Find the ARR tables' },
        { id: 's3', title: 'Break down by plan', status: 'skipped' },
        { id: 's2', title: 'Trend by region, weekly' },
        { title: 'Compare to Q3' },
      ],
    });
    await waitFor(() => expect(screen.queryByRole('form', { name: 'Edit plan' })).toBeNull());
  });

  it('saves against the plan it was opened on, without reverting what the agent did meanwhile', async () => {
    const onSave = vi.fn(async () => ({ ok: true as const }));
    const { rerender } = render(<PlanPanel plan={plan()} canEdit onSave={onSave} />);
    fireEvent.click(screen.getByRole('button', { name: 'Edit' }));
    // The agent finishes s2 while the form is open.
    const advanced = plan({ version: 5, steps: plan().steps.map((s) => (s.id === 's2' ? { ...s, status: 'done' } : s)) });
    rerender(<PlanPanel plan={advanced} canEdit onSave={onSave} />);
    fireEvent.change(screen.getByLabelText('Step 3 title'), { target: { value: 'Break down by plan tier' } });
    fireEvent.click(screen.getByRole('button', { name: 'Save plan' }));
    await waitFor(() => expect(onSave).toHaveBeenCalledTimes(1));
    const edit = (onSave.mock.calls[0] as unknown[])[0] as { version: number; steps: Array<{ id?: string; status?: string }> };
    // v4, so the server refuses it (409) rather than write over v5.
    expect(edit.version).toBe(4);
    // And no step carries a status the user didn't set.
    expect(edit.steps.every((s) => s.status === undefined)).toBe(true);
  });

  it('after a conflict, restarts the form from the latest plan and says so', async () => {
    const latest = plan({ version: 7, purpose: 'Their purpose', steps: [{ id: 's1', title: 'Their step', status: 'done' }] });
    const onSave = vi
      .fn()
      .mockResolvedValueOnce({ ok: false, error: 'The plan changed while you were editing.', latest })
      .mockResolvedValueOnce({ ok: true });
    render(<PlanPanel plan={plan()} canEdit onSave={onSave} />);
    fireEvent.click(screen.getByRole('button', { name: 'Edit' }));
    fireEvent.change(screen.getByLabelText('Purpose'), { target: { value: 'Mine' } });
    fireEvent.click(screen.getByRole('button', { name: 'Save plan' }));
    expect((await screen.findByRole('alert')).textContent).toMatch(/changed while you were editing/);
    expect((screen.getByLabelText('Purpose') as HTMLTextAreaElement).value).toBe('Their purpose');
    expect((screen.getByLabelText('Step 1 title') as HTMLInputElement).value).toBe('Their step');
    fireEvent.click(screen.getByRole('button', { name: 'Save plan' }));
    await waitFor(() => expect(onSave).toHaveBeenCalledTimes(2));
    expect(onSave.mock.calls[1][0]).toEqual({ version: 7, purpose: 'Their purpose', steps: [{ id: 's1', title: 'Their step' }] });
  });

  it('links an answer only once its message is on screen', () => {
    const onOpenMessage = vi.fn();
    const props = { plan: plan(), canEdit: false, onOpenMessage };
    // Still streaming: the reply is on screen under its client id only.
    const { rerender } = render(<PlanPanel {...props} messageIds={messageLinkTargets([{ id: 'client-1' }])} />);
    expect(screen.queryByRole('button', { name: 'Go to answer' })).toBeNull();
    // Done: saved as m1, still rendered under its client id.
    rerender(<PlanPanel {...props} messageIds={messageLinkTargets([{ id: 'client-1', savedId: 'm1' }])} />);
    fireEvent.click(screen.getByRole('button', { name: 'Go to answer' }));
    expect(onOpenMessage).toHaveBeenCalledWith('client-1');
    // After a reload it renders under m1 itself.
    rerender(<PlanPanel {...props} messageIds={messageLinkTargets([{ id: 'm1' }])} />);
    fireEvent.click(screen.getByRole('button', { name: 'Go to answer' }));
    expect(onOpenMessage).toHaveBeenLastCalledWith('m1');
  });
});
