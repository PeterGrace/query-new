// @vitest-environment jsdom
import { afterEach, describe, expect, it, vi } from 'vitest';
import { cleanup, fireEvent, render, screen } from '@testing-library/react';
import type { PaperDetail } from '@/lib/paper/types';
import { PaperHeader } from './PaperHeader';

/** The save status covers the title too: never "Saved" while a rename waits or was refused. */

afterEach(cleanup);

const PAPER: PaperDetail = {
  id: '11111111-1111-4111-8111-111111111111',
  title: 'Q3',
  icon: null,
  session_id: '22222222-2222-4222-8222-222222222222',
  view_access: 'private',
  edit_access: 'private',
  owner: { id: 'u1', email: 'o@acme.com' },
  is_owner: true,
  updated_at: '',
  created_at: '',
  excerpt: '',
  labels: [],
  role: 'owner',
  can_edit: true,
  can_comment: true,
  can_run: true,
  viewer_id: 'u1',
};

function renderHeader(props: { pending?: boolean; titleFailed?: boolean; onRetryTitle?: () => void; paper?: PaperDetail }) {
  const noop = () => {};
  return render(
    <PaperHeader
      paper={props.paper ?? PAPER}
      status="synced"
      pending={props.pending ?? false}
      titleFailed={props.titleFailed ?? false}
      onRetryTitle={props.onRetryTitle ?? noop}
      people={[]}
      suggestionCount={0}
      openThreads={0}
      panel={null}
      agentBusy={false}
      onPanel={noop}
      onReview={noop}
      onAcceptAll={noop}
      onRejectAll={noop}
      onShare={noop}
      onHistory={noop}
      onExport={noop}
      onDuplicate={noop}
      onDelete={noop}
      fullWidth={false}
      onToggleWidth={noop}
      onLabelsChange={noop}
    />,
  );
}

describe('PaperHeader save status', () => {
  it('says Saving while a change waits', () => {
    renderHeader({ pending: true });
    expect(screen.queryByText(/Saving/)).not.toBeNull();
    expect(screen.queryByText(/Saved/)).toBeNull();
  });

  it('reports a refused title and retries it', () => {
    const onRetryTitle = vi.fn();
    renderHeader({ titleFailed: true, onRetryTitle });
    expect(screen.queryByText(/Title not saved/)).not.toBeNull();
    expect(screen.queryByText(/Saved/)).toBeNull();
    fireEvent.click(screen.getByRole('button', { name: 'Retry' }));
    expect(onRetryTitle).toHaveBeenCalledTimes(1);
  });
});

const LABEL = { id: 'l1', name: 'Board', description: null, color: 'slate', owner: { id: 'u1', email: 'o@acme.com' }, created_at: '', updated_at: '' };

describe('PaperHeader labels', () => {
  it('offers an editor to add a label', () => {
    renderHeader({});
    expect(screen.queryByRole('button', { name: /Add label/ })).not.toBeNull();
  });

  it("shows a viewer the paper's labels, without a way to change them", () => {
    renderHeader({ paper: { ...PAPER, role: 'viewer', is_owner: false, can_edit: false, labels: [LABEL] } });
    expect(screen.queryByText('Board')).not.toBeNull();
    expect(screen.queryByRole('button', { name: /label/i })).toBeNull();
  });
});
