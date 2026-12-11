// @vitest-environment jsdom
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { cleanup, fireEvent, render, screen, waitFor } from '@testing-library/react';

const toastSuccess = vi.fn();
vi.mock('sonner', () => ({ toast: { success: (...args: unknown[]) => toastSuccess(...args), error: vi.fn() } }));

const { TestEmailSender } = await import('./TestEmailSender');

const fetchMock = vi.fn();
const json = (body: unknown, status = 200) => Promise.resolve(new Response(JSON.stringify(body), { status }));
const CONFIGURED = { configured: true, sender: { source: 'org-config', provider: 'smtp', from: 'mail@acme.com' } };

beforeEach(() => {
  fetchMock.mockReset();
  toastSuccess.mockClear();
  vi.stubGlobal('fetch', fetchMock);
});

afterEach(() => {
  cleanup();
  vi.unstubAllGlobals();
});

describe('TestEmailSender', () => {
  it('says email is not configured and offers no button', async () => {
    fetchMock.mockReturnValueOnce(json({ configured: false, error: null }));
    render(<TestEmailSender />);
    expect(await screen.findByText(/Not set up: save a sender in Settings → Admin → Email/)).toBeTruthy();
    expect(screen.queryByRole('button')).toBeNull();
  });

  it('shows why a configured sender is unusable', async () => {
    fetchMock.mockReturnValueOnce(json({ configured: false, error: 'EMAIL_FROM must be set' }));
    render(<TestEmailSender />);
    expect((await screen.findByRole('alert')).textContent).toContain('EMAIL_FROM must be set');
    expect(screen.queryByRole('button')).toBeNull();
  });

  it('names the sender and sends a test email', async () => {
    fetchMock.mockReturnValueOnce(json(CONFIGURED)).mockReturnValueOnce(json({ sent: true, to: 'admin@acme.com' }));
    render(<TestEmailSender />);
    expect((await screen.findByText(/Sending from/)).textContent).toContain('through SMTP (org config)');
    fireEvent.click(screen.getByRole('button', { name: 'Send test email' }));
    await waitFor(() => expect(toastSuccess).toHaveBeenCalledWith('Test email sent to admin@acme.com'));
    expect(fetchMock).toHaveBeenLastCalledWith('/api/admin/test-email', { method: 'POST' });
  });

  it('keeps a send failure on screen', async () => {
    fetchMock.mockReturnValueOnce(json(CONFIGURED)).mockReturnValueOnce(json({ error: 'Sending through smtp failed: 535' }, 502));
    render(<TestEmailSender />);
    fireEvent.click(await screen.findByRole('button', { name: 'Send test email' }));
    expect((await screen.findByRole('alert')).textContent).toBe('Sending through smtp failed: 535');
    expect(toastSuccess).not.toHaveBeenCalled();
  });

  it('reports a status that could not be loaded', async () => {
    fetchMock.mockReturnValueOnce(json({ error: 'Forbidden' }, 403));
    render(<TestEmailSender />);
    expect((await screen.findByRole('alert')).textContent).toBe('Forbidden');
  });
});
