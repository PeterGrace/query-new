// @vitest-environment jsdom
import { afterEach, describe, expect, it } from 'vitest';
import { cleanup, fireEvent, render, screen } from '@testing-library/react';
import type { PaperDetail } from '@/lib/paper/types';
import { PaperShareDialog } from './PaperShareDialog';

/** Inviting adds members to the paper's session, which only its owner may do. */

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

const renderFor = (paper: PaperDetail) => render(<PaperShareDialog paper={paper} open onOpenChange={() => {}} onChanged={() => {}} />);

describe('PaperShareDialog', () => {
  it('offers Invite people to the owner', () => {
    renderFor(PAPER);
    expect(screen.queryByText('Invite people')).not.toBeNull();
  });

  // The session route refuses it on a paper's session; the dialog's own switch shares the paper.
  it("opens the invite modal without its share-with-everyone row", () => {
    renderFor(PAPER);
    fireEvent.click(screen.getByText('Invite people'));
    expect(screen.queryByText('Email address')).not.toBeNull();
    expect(screen.queryByRole('button', { name: 'Share' })).toBeNull();
  });

  it('not to an editor', () => {
    renderFor({ ...PAPER, is_owner: false, role: 'editor', viewer_id: 'u2' });
    expect(screen.queryByText('Invite people')).toBeNull();
    expect(screen.queryByText('Copy link')).not.toBeNull();
  });
});
