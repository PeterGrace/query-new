// @vitest-environment jsdom
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { cleanup, fireEvent, render, screen, waitFor } from '@testing-library/react';

/**
 * Clicking a notification marks it read and, for one with an in-app link, opens
 * it; Clear all, the Archived tab and the email setting.
 */

const push = vi.fn();
vi.mock('next/navigation', () => ({ useRouter: () => ({ push }) }));

const { NotificationPanel } = await import('./NotificationPanel');

const notification = (link: string | null) => ({
  id: 'n1',
  type: 'comment_mention',
  title: 'sam@acme.com mentioned you',
  body: 'On "ARR": hi',
  isRead: false,
  createdAt: null,
  scheduledQueryId: null,
  link,
});

const handlers = { unreadCount: 0, archived: null, onLoadArchived: vi.fn(), onClearAll: vi.fn() };

beforeEach(() => {
  push.mockReset();
});

afterEach(() => {
  cleanup();
});

describe('NotificationPanel', () => {
  it('opens the linked page and reports the navigation', () => {
    const onNavigate = vi.fn();
    render(<NotificationPanel notifications={[notification('/chat/s1')]} {...handlers} onMarkRead={vi.fn()} onNavigate={onNavigate} />);
    fireEvent.click(screen.getByText('sam@acme.com mentioned you'));
    expect(push).toHaveBeenCalledWith('/chat/s1');
    expect(onNavigate).toHaveBeenCalled();
  });

  it('marks a linked notification read', () => {
    const onMarkRead = vi.fn();
    render(<NotificationPanel notifications={[notification('/chat/s1')]} {...handlers} onMarkRead={onMarkRead} />);
    fireEvent.click(screen.getByText('sam@acme.com mentioned you'));
    expect(onMarkRead).toHaveBeenCalledWith('n1');
  });

  it('marks a notification without a link read and stays on the page', () => {
    const onMarkRead = vi.fn();
    render(<NotificationPanel notifications={[notification(null)]} {...handlers} onMarkRead={onMarkRead} />);
    fireEvent.click(screen.getByText('sam@acme.com mentioned you'));
    expect(onMarkRead).toHaveBeenCalledWith('n1');
    expect(push).not.toHaveBeenCalled();
  });

  it('does not follow a protocol-relative link that leaves the app', () => {
    render(<NotificationPanel notifications={[notification('//evil.example/x')]} {...handlers} onMarkRead={vi.fn()} />);
    fireEvent.click(screen.getByText('sam@acme.com mentioned you'));
    expect(push).not.toHaveBeenCalled();
  });

  it('does not follow a backslash link that browsers resolve to another host', () => {
    render(<NotificationPanel notifications={[notification('/\\evil.example/x')]} {...handlers} onMarkRead={vi.fn()} />);
    fireEvent.click(screen.getByText('sam@acme.com mentioned you'));
    expect(push).not.toHaveBeenCalled();
  });

  it('clears the inbox with Clear all, offered only while it has notifications', () => {
    const onClearAll = vi.fn();
    const { rerender } = render(<NotificationPanel notifications={[notification(null)]} {...handlers} onClearAll={onClearAll} onMarkRead={vi.fn()} />);
    fireEvent.click(screen.getByRole('button', { name: 'Clear all' }));
    expect(onClearAll).toHaveBeenCalled();
    rerender(<NotificationPanel notifications={[]} {...handlers} onClearAll={onClearAll} onMarkRead={vi.fn()} />);
    expect(screen.queryByRole('button', { name: 'Clear all' })).toBeNull();
    expect(screen.getByText('No notifications')).toBeTruthy();
  });

  it('loads and lists the archived notifications on the Archived tab', () => {
    const onLoadArchived = vi.fn();
    const { rerender } = render(<NotificationPanel notifications={[]} {...handlers} onLoadArchived={onLoadArchived} onMarkRead={vi.fn()} />);
    // Radix tabs select on mouse down, as a pointer does.
    fireEvent.mouseDown(screen.getByRole('tab', { name: 'Archived' }));
    expect(onLoadArchived).toHaveBeenCalled();
    const old = { ...notification(null), id: 'n2', title: 'Old alert', isRead: true };
    rerender(<NotificationPanel notifications={[]} {...handlers} archived={[old]} onLoadArchived={onLoadArchived} onMarkRead={vi.fn()} />);
    expect(screen.getByText('Old alert')).toBeTruthy();
    expect(screen.queryByRole('button', { name: 'Clear all' })).toBeNull();
  });

  it('moves between the tabs with the arrow keys, each tab wired to its panel', async () => {
    const onLoadArchived = vi.fn();
    render(<NotificationPanel notifications={[notification(null)]} {...handlers} onLoadArchived={onLoadArchived} onMarkRead={vi.fn()} />);
    const inbox = screen.getByRole('tab', { name: 'Inbox' });
    const panel = screen.getByRole('tabpanel');
    expect(panel.id).toBe(inbox.getAttribute('aria-controls'));
    // Radix makes the panel a Tab stop, so it must show focus.
    expect(panel.tabIndex).toBe(0);
    expect(panel.className).toContain('focus-visible:ring-[3px]');
    inbox.focus();
    fireEvent.keyDown(inbox, { key: 'ArrowRight' });
    // Radix moves the focus on the next task.
    await waitFor(() => expect(document.activeElement).toBe(screen.getByRole('tab', { name: 'Archived' })));
    expect(onLoadArchived).toHaveBeenCalled();
  });

  it("shows the server's unread count on the Inbox tab, as the sidebar badge does", () => {
    render(<NotificationPanel notifications={[notification(null)]} {...handlers} unreadCount={25} onMarkRead={vi.fn()} />);
    expect(screen.getByRole('tab', { name: 'Inbox 25' })).toBeTruthy();
  });

  it('saves the email choice from the settings view', async () => {
    const fetchMock = vi.fn(async (_url: string, init?: RequestInit) =>
      ({ ok: true, json: async () => (init?.method === 'PATCH' ? {} : { emailNotifications: false, emailAvailable: true }) }) as Response,
    );
    vi.stubGlobal('fetch', fetchMock);
    try {
      render(<NotificationPanel notifications={[]} {...handlers} onMarkRead={vi.fn()} />);
      fireEvent.click(screen.getByRole('button', { name: 'Notification settings' }));
      const toggle = await screen.findByRole('switch', { name: 'Email notifications' });
      await waitFor(() => expect(toggle.hasAttribute('disabled')).toBe(false));
      fireEvent.click(toggle);
      await waitFor(() =>
        expect(fetchMock).toHaveBeenCalledWith('/api/notifications/settings', expect.objectContaining({ method: 'PATCH', body: JSON.stringify({ emailNotifications: true }) })),
      );
      expect(toggle.getAttribute('aria-checked')).toBe('true');
      fireEvent.click(screen.getByRole('button', { name: 'Back' }));
      expect(screen.getByRole('tab', { name: 'Inbox' })).toBeTruthy();
    } finally {
      vi.unstubAllGlobals();
    }
  });

  it('shows the email choice as unavailable while the org has no sender', async () => {
    vi.stubGlobal('fetch', vi.fn(async () => ({ ok: true, json: async () => ({ emailNotifications: false, emailAvailable: false }) }) as Response));
    try {
      render(<NotificationPanel notifications={[]} {...handlers} onMarkRead={vi.fn()} />);
      fireEvent.click(screen.getByRole('button', { name: 'Notification settings' }));
      expect(await screen.findByText("Email isn't set up for your organization yet.")).toBeTruthy();
      expect(screen.getByRole('switch', { name: 'Email notifications' }).hasAttribute('disabled')).toBe(true);
    } finally {
      vi.unstubAllGlobals();
    }
  });

  it('disables the switch while a save is in flight, so saves cannot land out of order', async () => {
    let finishSave!: (r: Response) => void;
    vi.stubGlobal('fetch', vi.fn((_url: string, init?: RequestInit) =>
      init?.method === 'PATCH'
        ? new Promise<Response>((resolve) => { finishSave = resolve; })
        : Promise.resolve({ ok: true, json: async () => ({ emailNotifications: false, emailAvailable: true }) } as Response),
    ));
    try {
      render(<NotificationPanel notifications={[]} {...handlers} onMarkRead={vi.fn()} />);
      fireEvent.click(screen.getByRole('button', { name: 'Notification settings' }));
      const toggle = await screen.findByRole('switch', { name: 'Email notifications' });
      await waitFor(() => expect(toggle.hasAttribute('disabled')).toBe(false));
      fireEvent.click(toggle);
      await waitFor(() => expect(toggle.hasAttribute('disabled')).toBe(true));
      finishSave({ ok: true } as Response);
      await waitFor(() => expect(toggle.hasAttribute('disabled')).toBe(false));
      expect(toggle.getAttribute('aria-checked')).toBe('true');
    } finally {
      vi.unstubAllGlobals();
    }
  });

  it('saves the Slack thread choice from the settings view', async () => {
    const fetchMock = vi.fn(async (_url: string, init?: RequestInit) =>
      ({ ok: true, json: async () => (init?.method === 'PATCH' ? {} : { emailNotifications: false, emailAvailable: true, slackThreadNotifications: true, slackAvailable: true }) }) as Response,
    );
    vi.stubGlobal('fetch', fetchMock);
    try {
      render(<NotificationPanel notifications={[]} {...handlers} onMarkRead={vi.fn()} />);
      fireEvent.click(screen.getByRole('button', { name: 'Notification settings' }));
      const toggle = await screen.findByRole('switch', { name: 'Slack thread replies' });
      await waitFor(() => expect(toggle.getAttribute('aria-checked')).toBe('true'));
      fireEvent.click(toggle);
      await waitFor(() =>
        expect(fetchMock).toHaveBeenCalledWith('/api/notifications/settings', expect.objectContaining({ method: 'PATCH', body: JSON.stringify({ slackThreadNotifications: false }) })),
      );
      expect(toggle.getAttribute('aria-checked')).toBe('false');
    } finally {
      vi.unstubAllGlobals();
    }
  });

  it('shows the Slack choice as unavailable while the org has no Slack app', async () => {
    vi.stubGlobal('fetch', vi.fn(async () => ({ ok: true, json: async () => ({ emailNotifications: false, emailAvailable: true, slackThreadNotifications: false, slackAvailable: false }) }) as Response));
    try {
      render(<NotificationPanel notifications={[]} {...handlers} onMarkRead={vi.fn()} />);
      fireEvent.click(screen.getByRole('button', { name: 'Notification settings' }));
      expect(await screen.findByText("Slack isn't set up for your organization yet.")).toBeTruthy();
      expect(screen.getByRole('switch', { name: 'Slack thread replies' }).hasAttribute('disabled')).toBe(true);
    } finally {
      vi.unstubAllGlobals();
    }
  });

  it('says so when the settings fail to load', async () => {
    vi.stubGlobal('fetch', vi.fn(async () => ({ ok: false }) as Response));
    try {
      render(<NotificationPanel notifications={[]} {...handlers} onMarkRead={vi.fn()} />);
      fireEvent.click(screen.getByRole('button', { name: 'Notification settings' }));
      expect(await screen.findByText("Couldn't load your settings. Close and reopen the panel to try again.")).toBeTruthy();
    } finally {
      vi.unstubAllGlobals();
    }
  });
});
