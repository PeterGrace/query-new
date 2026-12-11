// @vitest-environment jsdom
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { cleanup, render, screen, waitFor } from '@testing-library/react';
import type { ChatMessage } from '@/types';

/** "Save as eval" is offered on answers only when the server says the viewer is an org admin. */

vi.mock('@/hooks/useAuth', () => ({ useAuth: () => ({ user: null }) }));
vi.mock('@/hooks/useBranding', () => ({ useBranding: () => ({ productName: 'query.new' }) }));
vi.mock('./AskDataTeamButton', () => ({ AskDataTeamButton: () => null }));

const { MessageList } = await import('./MessageList');

const messages: ChatMessage[] = [
  { id: 'q', role: 'user', content: 'ARR?', timestamp: new Date(0) },
  { id: 'a', role: 'assistant', content: 'ARR is $24.4M.', timestamp: new Date(0) },
];

let status: { status: number; body: unknown };
const fetchMock = vi.fn(async () => new Response(JSON.stringify(status.body), { status: status.status }));

beforeEach(() => {
  fetchMock.mockClear();
  vi.stubGlobal('fetch', fetchMock);
});

afterEach(() => {
  cleanup();
  vi.unstubAllGlobals();
});

describe('MessageList Save as eval', () => {
  it('offers it to an admin', async () => {
    status = { status: 200, body: { isAdmin: true, impersonating: null } };
    render(<MessageList messages={messages} sessionId="s1" />);
    expect(await screen.findByRole('button', { name: 'Message actions' })).toBeTruthy();
    expect(fetchMock).toHaveBeenCalledWith('/api/admin/status');
  });

  it('does not offer it to a member, or when the check fails', async () => {
    status = { status: 200, body: { isAdmin: false, impersonating: null } };
    render(<MessageList messages={messages} sessionId="s1" />);
    await waitFor(() => expect(fetchMock).toHaveBeenCalled());
    expect(screen.queryByRole('button', { name: 'Message actions' })).toBeNull();
    cleanup();
    status = { status: 401, body: { error: 'Unauthorized' } };
    render(<MessageList messages={messages} sessionId="s1" />);
    await waitFor(() => expect(fetchMock).toHaveBeenCalledTimes(2));
    expect(screen.queryByRole('button', { name: 'Message actions' })).toBeNull();
  });

  it('does not ask without a session', () => {
    render(<MessageList messages={messages} />);
    expect(fetchMock).not.toHaveBeenCalled();
  });
});
