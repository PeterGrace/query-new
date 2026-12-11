// @vitest-environment jsdom
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { cleanup, fireEvent, render, screen, waitFor, within } from '@testing-library/react';

/** Users card over a fake /api/admin/users and /api/admin/invites: adding members and removing users. */

const toast = vi.hoisted(() => ({ success: vi.fn(), error: vi.fn() }));
vi.mock('sonner', () => ({ toast }));

const { UserAccessManager } = await import('./UserAccessManager');
const { INVITE_EXPIRY_DAYS } = await import('@/lib/roles/invite-expiry');

const user = (id: string, email: string, role: 'owner' | 'admin' | 'member', disabledAt: string | null = null) => ({
  id,
  email,
  role,
  disabledAt,
  lastActiveAt: null,
});
const USERS = [
  user('u-me', 'me@acme.com', 'admin'),
  user('u-owner', 'boss@acme.com', 'owner'),
  user('u-bob', 'bob@acme.com', 'member'),
  user('u-carol', 'carol@acme.com', 'member'),
  user('u-off', 'off@acme.com', 'member', '2026-10-01T00:00:00.000Z'),
];
const WAITING = {
  id: 'i-1',
  email: 'waiting@acme.com',
  role: 'member',
  createdAt: '2026-11-01T00:00:00.000Z',
  expiresAt: '2026-11-15T12:00:00.000Z' as string | null,
  status: 'pending' as 'pending' | 'expired',
  invitedBy: 'me@acme.com',
};

// A disabled user stays pending after signing in (acceptPendingMember), so they can have an open add.
const OFF_WAITING = { ...WAITING, id: 'i-off', email: 'off@acme.com', role: 'admin' };
const EXPIRED = { ...WAITING, id: 'i-old', email: 'old@acme.com', expiresAt: '2026-10-20T12:00:00.000Z', status: 'expired' as const };
const LEGACY = { ...WAITING, id: 'i-legacy', email: 'legacy@acme.com', expiresAt: null };
const OWNER_ADD = { ...WAITING, id: 'i-boss', email: 'boss2@acme.com', role: 'owner' };

let viewerRole: 'owner' | 'admin';
let canDisable: boolean | undefined;
let pendingAdds: (typeof WAITING)[];
let requests: { method: string; url: string; body?: unknown }[];
let refuse: { status: number; error: string } | null;

function json(body: unknown, status = 200) {
  return new Response(JSON.stringify(body), { status, headers: { 'Content-Type': 'application/json' } });
}

async function fakeApi(input: RequestInfo | URL, init?: RequestInit): Promise<Response> {
  const url = String(input);
  const method = init?.method ?? 'GET';
  const body = init?.body ? JSON.parse(String(init.body)) : undefined;
  requests.push({ method, url, body });
  if (url === '/api/admin/users' && method === 'GET') {
    return json({ users: USERS, pending: pendingAdds, viewer: { email: 'me@acme.com', role: viewerRole, canDisable } });
  }
  if (refuse) return json({ error: refuse.error }, refuse.status);
  if (url === '/api/admin/invites' && method === 'POST') {
    return json({ pending: { id: 'i-2', email: body.email.trim().toLowerCase(), role: body.role, createdAt: '2026-11-02T00:00:00.000Z', invitedBy: 'me@acme.com' } }, 201);
  }
  if (url.startsWith('/api/admin/invites/') && method === 'DELETE') return json({ ok: true });
  if (url.startsWith('/api/admin/invites/') && url.endsWith('/resend') && method === 'POST') {
    const add = pendingAdds.find((p) => url === `/api/admin/invites/${p.id}/resend`)!;
    return json({ pending: { ...add, expiresAt: '2026-11-27T12:00:00.000Z', status: 'pending' } });
  }
  // Like the server: a role change or removal closes that email's pending add.
  const target = USERS.find((u) => url.startsWith('/api/admin/users/' + u.id));
  if (target) pendingAdds = pendingAdds.filter((p) => p.email !== target.email);
  if (target && method === 'PATCH') return json({ user: { ...target, ...body } });
  if (url.endsWith('/remove') && method === 'POST') {
    return json({ reassigned: { sessions: 2, dashboards: 1, workflows: 0, decks: 0, papers: 0, scheduledQueries: 0, labels: 0 }, revokedTokens: 1 });
  }
  throw new Error('unexpected ' + method + ' ' + url);
}

async function renderCard(role: 'owner' | 'admin' = 'admin') {
  viewerRole = role;
  render(<UserAccessManager />);
  await screen.findByText('bob@acme.com');
}

beforeEach(() => {
  canDisable = undefined;
  requests = [];
  pendingAdds = [WAITING];
  refuse = null;
  vi.stubGlobal('fetch', vi.fn(fakeApi));
  vi.stubGlobal('confirm', vi.fn(() => true));
  toast.success.mockClear();
  toast.error.mockClear();
});

afterEach(() => {
  cleanup();
  vi.unstubAllGlobals();
});

describe('UserAccessManager: add member', () => {
  it("offers Disable only where accounts are managed (the deployment's own org)", async () => {
    await renderCard('owner');
    expect(screen.getAllByRole('button', { name: 'Disable' }).length).toBeGreaterThan(0);
    cleanup();
    canDisable = false;
    await renderCard('owner');
    expect(screen.queryAllByRole('button', { name: /^(Disable|Enable)$/ })).toEqual([]);
  });

  it('lists people waiting for their first sign-in and says sign-in rules still apply', async () => {
    await renderCard();
    expect(screen.getByText('waiting@acme.com')).toBeTruthy();
    expect(screen.getByText('Waiting for first sign-in')).toBeTruthy();
    expect(screen.getByText(/still have to pass your sign-in rules/)).toBeTruthy();
  });

  it('adds a member with the chosen role', async () => {
    await renderCard();
    fireEvent.change(screen.getByLabelText('Email to add'), { target: { value: 'New@Acme.com' } });
    fireEvent.change(screen.getByLabelText('Role for the new member'), { target: { value: 'admin' } });
    fireEvent.click(screen.getByRole('button', { name: 'Add member' }));

    await screen.findByText('new@acme.com');
    expect(requests.at(-1)).toEqual({ method: 'POST', url: '/api/admin/invites', body: { email: 'New@Acme.com', role: 'admin' } });
    expect((screen.getByLabelText('Email to add') as HTMLInputElement).value).toBe('');
    expect(toast.success).toHaveBeenCalledWith('Added new@acme.com');
  });

  it("shows the server's refusal and keeps the form", async () => {
    await renderCard();
    refuse = { status: 409, error: 'bob@acme.com is already a user. Change their role in the list.' };
    fireEvent.change(screen.getByLabelText('Email to add'), { target: { value: 'bob@acme.com' } });
    fireEvent.click(screen.getByRole('button', { name: 'Add member' }));

    await waitFor(() => expect(toast.error).toHaveBeenCalledWith(refuse!.error));
    expect((screen.getByLabelText('Email to add') as HTMLInputElement).value).toBe('bob@acme.com');
  });

  it('offers owner only to owners', async () => {
    await renderCard('admin');
    const options = () => within(screen.getByLabelText('Role for the new member')).getAllByRole('option').map((o) => o.textContent);
    expect(options()).toEqual(['Admin', 'Member']);
    cleanup();
    await renderCard('owner');
    expect(options()).toEqual(['Owner', 'Admin', 'Member']);
  });

  it('cancels a pending add', async () => {
    await renderCard();
    fireEvent.click(screen.getByRole('button', { name: 'Cancel adding waiting@acme.com' }));
    await waitFor(() => expect(screen.queryByText('waiting@acme.com')).toBeNull());
    expect(requests.at(-1)).toMatchObject({ method: 'DELETE', url: '/api/admin/invites/i-1' });
  });
});

describe('UserAccessManager: expiry and resend', () => {
  const rowOf = (email: string) => screen.getByText(email).closest('div')!;

  it('shows when each add expires, marks expired ones, and says nothing for one that never expires', async () => {
    pendingAdds = [WAITING, EXPIRED, LEGACY];
    await renderCard();
    expect(rowOf('waiting@acme.com').textContent).toMatch(/expires Nov 15(, 2026)?/);
    expect(within(rowOf('old@acme.com')).getByText('Expired')).toBeTruthy();
    expect(rowOf('old@acme.com').textContent).toMatch(/on Oct 20(, 2026)?/);
    expect(rowOf('old@acme.com').textContent).not.toContain('Waiting for first sign-in');
    expect(rowOf('legacy@acme.com').textContent).not.toContain('expires');
  });

  it('resends an expired add, which is then waiting again with its new expiry', async () => {
    pendingAdds = [WAITING, EXPIRED];
    await renderCard();
    fireEvent.click(screen.getByRole('button', { name: `Give old@acme.com another ${INVITE_EXPIRY_DAYS} days to join` }));
    await waitFor(() => expect(toast.success).toHaveBeenCalledWith(expect.stringMatching(/^old@acme\.com can join until Nov 27(, 2026)?$/)));
    expect(requests.at(-1)).toEqual({ method: 'POST', url: '/api/admin/invites/i-old/resend', body: undefined });
    expect(within(rowOf('old@acme.com')).queryByText('Expired')).toBeNull();
    expect(rowOf('old@acme.com').textContent).toMatch(/expires Nov 27(, 2026)?/);
  });

  it("shows a refused resend's reason", async () => {
    await renderCard();
    refuse = { status: 404, error: 'Not found' };
    fireEvent.click(screen.getByRole('button', { name: `Give waiting@acme.com another ${INVITE_EXPIRY_DAYS} days to join` }));
    await waitFor(() => expect(toast.error).toHaveBeenCalledWith('Not found'));
  });

  it('offers Resend of an owner add only to owners, like Cancel', async () => {
    pendingAdds = [OWNER_ADD];
    await renderCard('admin');
    expect((screen.getByRole('button', { name: `Give boss2@acme.com another ${INVITE_EXPIRY_DAYS} days to join` }) as HTMLButtonElement).disabled).toBe(true);
    cleanup();
    await renderCard('owner');
    expect((screen.getByRole('button', { name: `Give boss2@acme.com another ${INVITE_EXPIRY_DAYS} days to join` }) as HTMLButtonElement).disabled).toBe(false);
  });
});

describe('UserAccessManager: pending adds closed by another change', () => {
  it('drops the pending add a role change closed', async () => {
    pendingAdds = [WAITING, OFF_WAITING];
    await renderCard();
    screen.getByRole('button', { name: 'Cancel adding off@acme.com' });
    fireEvent.change(screen.getByLabelText('Role of off@acme.com'), { target: { value: 'admin' } });

    await waitFor(() => expect(screen.queryByRole('button', { name: 'Cancel adding off@acme.com' })).toBeNull());
    expect(screen.getByRole('button', { name: 'Cancel adding waiting@acme.com' })).toBeTruthy();
  });

  it('drops the pending add a removal closed', async () => {
    pendingAdds = [WAITING, OFF_WAITING];
    await renderCard();
    fireEvent.click(screen.getByRole('button', { name: 'Remove off@acme.com' }));
    fireEvent.click(screen.getByRole('button', { name: 'Remove and hand over' }));

    await waitFor(() => expect(screen.queryByRole('button', { name: 'Cancel adding off@acme.com' })).toBeNull());
    expect(screen.getByRole('button', { name: 'Cancel adding waiting@acme.com' })).toBeTruthy();
  });
});

describe('UserAccessManager: remove', () => {
  it('removes a user, handing their content to the picked successor', async () => {
    await renderCard();
    fireEvent.click(screen.getByRole('button', { name: 'Remove bob@acme.com' }));

    const successor = screen.getByLabelText('Who takes over from bob@acme.com') as HTMLSelectElement;
    // Defaults to the acting admin; never the removed user or a disabled one.
    expect(successor.value).toBe('u-me');
    expect(within(successor).getAllByRole('option').map((o) => o.textContent)).toEqual([
      'me@acme.com',
      'boss@acme.com',
      'carol@acme.com',
    ]);
    fireEvent.change(successor, { target: { value: 'u-carol' } });
    fireEvent.click(screen.getByRole('button', { name: 'Remove and hand over' }));

    await waitFor(() => expect(screen.queryByText('bob@acme.com')).toBeNull());
    expect(requests).toContainEqual({ method: 'POST', url: '/api/admin/users/u-bob/remove', body: { reassignTo: 'u-carol' } });
    expect(toast.success).toHaveBeenCalledWith('Removed bob@acme.com; 3 items moved to carol@acme.com');
  });

  it('keeps the user when the admin backs out', async () => {
    await renderCard();
    fireEvent.click(screen.getByRole('button', { name: 'Remove bob@acme.com' }));
    fireEvent.click(screen.getByRole('button', { name: 'Keep' }));
    expect(screen.queryByLabelText('Who takes over from bob@acme.com')).toBeNull();
    expect(requests.some((r) => r.url.endsWith('/remove'))).toBe(false);
  });

  it('keeps the user listed when the server refuses', async () => {
    await renderCard();
    refuse = { status: 409, error: "The last owner can't be removed. Make someone else owner first." };
    fireEvent.click(screen.getByRole('button', { name: 'Remove bob@acme.com' }));
    fireEvent.click(screen.getByRole('button', { name: 'Remove and hand over' }));
    await waitFor(() => expect(toast.error).toHaveBeenCalledWith(refuse!.error));
    expect(screen.getByText('bob@acme.com')).toBeTruthy();
  });

  it("offers Remove only where the server would allow it: not yourself, and owners only to owners", async () => {
    await renderCard('admin');
    const removeButton = (email: string) => screen.getByRole('button', { name: 'Remove ' + email }) as HTMLButtonElement;
    expect(removeButton('me@acme.com').disabled).toBe(true);
    expect(removeButton('boss@acme.com').disabled).toBe(true);
    expect(removeButton('bob@acme.com').disabled).toBe(false);
    cleanup();
    await renderCard('owner');
    expect(removeButton('boss@acme.com').disabled).toBe(false);
  });
});
