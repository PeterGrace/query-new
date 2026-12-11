// @vitest-environment jsdom
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { cleanup, fireEvent, render, screen, waitFor, within } from '@testing-library/react';

/** Settings → Admin → Config files: the agent's proposals, over a fake API. */

const toast = vi.hoisted(() => ({ success: vi.fn(), error: vi.fn(), info: vi.fn() }));
vi.mock('sonner', () => ({ toast }));

const { ConfigProposals } = await import('./ConfigProposals');

const ID = '11111111-1111-4111-8111-111111111111';
const BASE = '## Metrics\n\nRevenue is in USD.\n';
const PROPOSED = '## Metrics\n\nRevenue is in USD.\n\nARR excludes trials.\n';

const item = {
  id: ID,
  file: 'knowledge.md',
  baseVersion: 3,
  summary: 'Define ARR as excluding trials',
  rationale: 'User: ARR never counts trials',
  status: 'pending',
  createdByEmail: 'admin@acme.com',
  sessionId: 's-1',
  messageId: 'm-1',
  createdAt: '2026-11-12T00:00:00Z',
  decidedBy: null,
  decidedAt: null,
};

let list: (typeof item)[];
let latest: { version: number; content: string; createdBy: string | null };
let posts: { url: string; body: Record<string, unknown> }[];
let replies: Record<string, { status: number; body: unknown }[]>;

function json(body: unknown, status = 200) {
  return new Response(JSON.stringify(body), { status, headers: { 'Content-Type': 'application/json' } });
}

async function fakeApi(input: RequestInfo | URL, init?: RequestInit): Promise<Response> {
  const url = String(input);
  const method = init?.method ?? 'GET';
  if (url === '/api/admin/org-config/proposals' && method === 'GET') return json({ proposals: list, pending: list.length });
  if (url === `/api/admin/org-config/proposals/${ID}` && method === 'GET') {
    return json({ proposal: { ...item, proposedContent: PROPOSED }, base: BASE, latest });
  }
  const action = url.match(/\/(accept|reject)$/)?.[1];
  if (action && method === 'POST') {
    posts.push({ url, body: JSON.parse(String(init!.body)) });
    const reply = replies[action].shift() ?? { status: 200, body: action === 'accept' ? { status: 'accepted', version: 4, rebasedFrom: null } : { status: 'rejected' } };
    if (reply.status === 200) list = [];
    return json(reply.body, reply.status);
  }
  throw new Error(`unexpected ${method} ${url}`);
}

const onAccepted = vi.fn(async () => {});

beforeEach(() => {
  list = [item];
  latest = { version: 3, content: BASE, createdBy: 'admin@acme.com' };
  posts = [];
  replies = { accept: [], reject: [] };
  window.history.replaceState(null, '', '/settings/admin/files');
  vi.stubGlobal('fetch', vi.fn(fakeApi));
});

afterEach(() => {
  cleanup();
  vi.unstubAllGlobals();
  vi.clearAllMocks();
});

async function renderAndOpen() {
  render(<ConfigProposals packManaged={false} readOnlyReason={null} onAccepted={onAccepted} />);
  fireEvent.click(await screen.findByRole('button', { name: 'Review: Define ARR as excluding trials' }));
  return screen.findByRole('dialog');
}

describe('ConfigProposals', () => {
  it('lists pending proposals with the count, file, summary, who, and a link to the chat', async () => {
    render(<ConfigProposals packManaged={false} readOnlyReason={null} onAccepted={onAccepted} />);
    const row = within(await screen.findByRole('list', { name: 'Pending proposals' })).getByRole('listitem');
    expect(screen.getByText('1 pending')).toBeTruthy();
    expect(row.textContent).toContain('knowledge.md');
    expect(row.textContent).toContain('Define ARR as excluding trials');
    expect(row.textContent).toContain('admin@acme.com');
    expect(within(row).getByRole('link', { name: 'View chat' }).getAttribute('href')).toBe('/chat/s-1#message-m-1');
    // An admin who isn't in that chat can't open it.
    expect(row.textContent).toContain('opens only if you have access to that chat');
  });

  it('says when there are none', async () => {
    list = [];
    render(<ConfigProposals packManaged={false} readOnlyReason={null} onAccepted={onAccepted} />);
    expect(await screen.findByText(/No pending proposals/)).toBeTruthy();
  });

  it('shows the proposal as a diff from its base version, with the agent\'s summary of why', async () => {
    const dialog = await renderAndOpen();
    const diff = await within(dialog).findByRole('group', { name: 'Proposed change' });
    expect(diff.textContent).toContain('+ARR excludes trials.');
    expect(within(dialog).getByRole('figure', { name: "Agent's summary of why" }).textContent).toContain('User: ARR never counts trials');
    expect(within(dialog).queryByText(/latest version .* also changed/)).toBeNull();
  });

  it('notes when the latest version also changed the file', async () => {
    latest = { version: 5, content: 'Theirs.\n', createdBy: 'other@acme.com' };
    const dialog = await renderAndOpen();
    expect((await within(dialog).findByText(/The latest version \(5\) also changed knowledge\.md/)).textContent).toBeTruthy();
  });

  it('accepts: saves, reloads the files and the list', async () => {
    const dialog = await renderAndOpen();
    fireEvent.click(await within(dialog).findByRole('button', { name: 'Accept and save' }));
    await waitFor(() => expect(onAccepted).toHaveBeenCalled());
    expect(posts).toEqual([{ url: `/api/admin/org-config/proposals/${ID}/accept`, body: {} }]);
    expect(toast.success).toHaveBeenCalledWith('Accepted: saved as org config version 4');
    await waitFor(() => expect(screen.queryByRole('dialog')).toBeNull());
    expect(await screen.findByText(/No pending proposals/)).toBeTruthy();
  });

  it('rejects with a note, saving nothing', async () => {
    const dialog = await renderAndOpen();
    // The reason field shows only once rejecting.
    await within(dialog).findByRole('group', { name: 'Proposed change' });
    expect(within(dialog).queryByLabelText(/Reason for rejecting/)).toBeNull();
    fireEvent.click(within(dialog).getByRole('button', { name: 'Reject…' }));
    fireEvent.change(within(dialog).getByLabelText('Reason for rejecting (optional, kept in the audit log)'), { target: { value: ' Not org-wide ' } });
    fireEvent.click(within(dialog).getByRole('button', { name: 'Reject proposal' }));
    await waitFor(() => expect(toast.success).toHaveBeenCalledWith('Rejected; nothing was saved'));
    expect(posts).toEqual([{ url: `/api/admin/org-config/proposals/${ID}/reject`, body: { note: 'Not org-wide' } }]);
    expect(onAccepted).not.toHaveBeenCalled();
  });

  it('on a conflict, says nothing was saved and offers to mark it superseded or accept over the latest after review', async () => {
    replies.accept.push({ status: 409, body: { reason: 'conflict', error: 'changed', version: 5, createdBy: 'other@acme.com', theirs: '## Metrics\n\nRevenue is in EUR.\n', base: BASE } });
    const dialog = await renderAndOpen();
    fireEvent.click(await within(dialog).findByRole('button', { name: 'Accept and save' }));
    expect(await within(dialog).findByRole('heading', { name: 'knowledge.md changed since this proposal was made' })).toBeTruthy();
    expect(within(dialog).getByText(/other@acme\.com saved version 5.*Nothing was saved\./)).toBeTruthy();
    // What accepting over theirs does, reviewed before it can be chosen.
    expect(within(dialog).getByRole('group', { name: 'Accepting over version 5' }).textContent).toContain('-Revenue is in EUR.');
    expect(onAccepted).not.toHaveBeenCalled();

    fireEvent.click(within(dialog).getByRole('button', { name: 'Mark superseded' }));
    await waitFor(() => expect(toast.success).toHaveBeenCalledWith('Marked superseded; nothing was saved'));
    expect(posts.at(-1)).toEqual({ url: `/api/admin/org-config/proposals/${ID}/reject`, body: { superseded: true } });
  });

  it('accepting over the conflicting version sends it as the expected version', async () => {
    replies.accept.push({ status: 409, body: { reason: 'conflict', error: 'changed', version: 5, createdBy: null, theirs: 'Theirs.\n', base: BASE } });
    const dialog = await renderAndOpen();
    fireEvent.click(await within(dialog).findByRole('button', { name: 'Accept and save' }));
    fireEvent.click(await within(dialog).findByRole('button', { name: 'Accept over version 5' }));
    await waitFor(() => expect(onAccepted).toHaveBeenCalled());
    expect(posts.at(-1)).toEqual({ url: `/api/admin/org-config/proposals/${ID}/accept`, body: { expectedVersion: 5 } });
  });

  it('shows the error and issues when accepting fails validation, keeping it open', async () => {
    replies.accept.push({ status: 400, body: { error: 'Invalid', issues: [{ file: 'semantic.yaml', path: 'cubes[0]', message: 'bad' }] } });
    const dialog = await renderAndOpen();
    fireEvent.click(await within(dialog).findByRole('button', { name: 'Accept and save' }));
    const alert = await within(dialog).findByRole('alert');
    expect(alert.textContent).toContain('Invalid');
    expect(alert.textContent).toContain('semantic.yaml: cubes[0]: bad');
  });

  it('opens the proposal in ?proposal=<id>, and drops the param on close', async () => {
    window.history.replaceState(null, '', `/settings/admin/files?proposal=${ID}`);
    render(<ConfigProposals packManaged={false} readOnlyReason={null} onAccepted={onAccepted} />);
    const dialog = await screen.findByRole('dialog');
    expect(await within(dialog).findByRole('group', { name: 'Proposed change' })).toBeTruthy();
    // The footer's Close, not the dialog's own X.
    fireEvent.click(within(dialog).getAllByRole('button', { name: 'Close' })[0]);
    await waitFor(() => expect(screen.queryByRole('dialog')).toBeNull());
    expect(window.location.search).toBe('');
  });

  it('keeps accepting off, in the review and the conflict view, while the config is read-only here', async () => {
    replies.accept.push({ status: 409, body: { reason: 'conflict', error: 'changed', version: 5, createdBy: null, theirs: 'Theirs.\n', base: BASE } });
    const { rerender } = render(<ConfigProposals packManaged={false} readOnlyReason="Saved by a newer version." onAccepted={onAccepted} />);
    fireEvent.click(await screen.findByRole('button', { name: 'Review: Define ARR as excluding trials' }));
    const dialog = await screen.findByRole('dialog');
    expect((await within(dialog).findByRole('button', { name: 'Accept and save' })).hasAttribute('disabled')).toBe(true);
    // Reached while it was editable, then the config turned read-only.
    rerender(<ConfigProposals packManaged={false} readOnlyReason={null} onAccepted={onAccepted} />);
    fireEvent.click(within(dialog).getByRole('button', { name: 'Accept and save' }));
    await within(dialog).findByRole('button', { name: 'Accept over version 5' });
    rerender(<ConfigProposals packManaged={false} readOnlyReason="Saved by a newer version." onAccepted={onAccepted} />);
    expect(within(dialog).getByRole('button', { name: 'Accept over version 5' }).hasAttribute('disabled')).toBe(true);
    expect(within(dialog).getByText('Saved by a newer version.')).toBeTruthy();
  });
});
