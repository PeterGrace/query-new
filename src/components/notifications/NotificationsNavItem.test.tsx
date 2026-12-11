// @vitest-environment jsdom
import { afterEach, beforeAll, describe, expect, it, vi } from 'vitest';
import { cleanup, fireEvent, render, screen, waitFor } from '@testing-library/react';

/**
 * Opening the panel puts focus on the selected tab, not on its first button
 * ("Clear all"), so a second Enter can't clear the inbox.
 */

vi.mock('next/navigation', () => ({ useRouter: () => ({ push: vi.fn() }) }));
vi.mock('@/hooks/useIsMobile', () => ({ useIsMobile: () => false }));
const clearAll = vi.fn();
vi.mock('@/hooks/useNotifications', () => ({
  unreadBadge: (n: number) => String(n),
  useNotifications: () => ({
    unreadCount: 1,
    notifications: [{ id: 'n1', type: 'comment_mention', title: 'sam@acme.com mentioned you', body: 'hi', isRead: false, createdAt: null, scheduledQueryId: null, link: null }],
    archived: null,
    load: vi.fn(async () => {}),
    loadArchived: vi.fn(async () => {}),
    markRead: vi.fn(),
    clearAll,
  }),
}));

const { NotificationsNavItem } = await import('./NotificationsNavItem');

beforeAll(() => {
  // Radix positions the popover with these; jsdom has neither.
  vi.stubGlobal('ResizeObserver', class { observe() {} unobserve() {} disconnect() {} });
  Element.prototype.scrollIntoView ??= () => {};
});

afterEach(() => {
  cleanup();
});

describe('NotificationsNavItem', () => {
  it('focuses the Inbox tab when the panel opens, not Clear all', async () => {
    render(<NotificationsNavItem />);
    fireEvent.click(screen.getByRole('button', { name: 'Notifications, 1 unread' }));
    const inbox = await screen.findByRole('tab', { name: 'Inbox 1' });
    await waitFor(() => expect(document.activeElement).toBe(inbox));
    fireEvent.keyDown(inbox, { key: 'Enter' });
    expect(clearAll).not.toHaveBeenCalled();
  });
});
