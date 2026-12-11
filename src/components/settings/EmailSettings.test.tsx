// @vitest-environment jsdom
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { act, cleanup, fireEvent, render, screen, waitFor } from '@testing-library/react';
import { StrictMode } from 'react';
import { EmailFormSchema } from '@/lib/org-config/email-form';

/** Email settings form over a fake /api/admin/email, /api/admin/org-secrets and /api/admin/test-email. */

const toast = vi.hoisted(() => ({ success: vi.fn(), error: vi.fn() }));
vi.mock('sonner', () => ({ toast }));

const { EmailSettings } = await import('./EmailSettings');

interface Loaded {
  version: number | null;
  packOwned: boolean;
  email: unknown;
  error: string | null;
  deploymentDefaults: boolean;
}

const RESEND = { provider: 'resend', from: 'mail@acme.com', resend: { apiKeyRef: 'secret:RESEND' } };

let loaded: Loaded;
let status: unknown;
let putResponse: { status: number; body: unknown };
let testResponse: { status: number; body: unknown };
let puts: Record<string, unknown>[];
let testSends: number;

function json(body: unknown, status = 200) {
  return new Response(JSON.stringify(body), { status, headers: { 'Content-Type': 'application/json' } });
}

async function fakeApi(input: RequestInfo | URL, init?: RequestInit): Promise<Response> {
  const url = String(input);
  const method = init?.method ?? 'GET';
  if (url === '/api/admin/org-secrets') {
    return json({ available: true, secrets: [{ name: 'RESEND', updatedAt: '2026-11-01T00:00:00Z' }, { name: 'SMTP_PW', updatedAt: '2026-11-01T00:00:00Z' }] });
  }
  if (url === '/api/admin/email' && method === 'GET') return json(loaded);
  if (url === '/api/admin/email' && method === 'PUT') {
    puts.push(JSON.parse(String(init?.body)));
    return json(putResponse.body, putResponse.status);
  }
  if (url === '/api/admin/test-email' && method === 'GET') return json(status);
  if (url === '/api/admin/test-email' && method === 'POST') {
    testSends++;
    return json(testResponse.body, testResponse.status);
  }
  throw new Error(`unexpected ${method} ${url}`);
}

beforeEach(() => {
  loaded = { version: 7, packOwned: false, email: null, error: null, deploymentDefaults: false };
  status = { configured: false, error: null };
  putResponse = { status: 200, body: { version: 8 } };
  testResponse = { status: 200, body: { sent: true, to: 'admin@acme.com' } };
  puts = [];
  testSends = 0;
  vi.stubGlobal('fetch', vi.fn(fakeApi));
});

afterEach(() => {
  cleanup();
  vi.unstubAllGlobals();
  toast.success.mockClear();
});

async function renderLoaded() {
  render(<EmailSettings />);
  return screen.findByLabelText('Provider');
}
const save = () => fireEvent.click(screen.getByRole('button', { name: /^Save$/ }));
const type = (label: RegExp | string, value: string) => fireEvent.change(screen.getByLabelText(label), { target: { value } });

describe('EmailSettings', () => {
  it("tells another org it sends no email until it sets a sender up, and saves a Resend sender the schema accepts", async () => {
    expect(await renderLoaded()).toHaveProperty('value', 'resend');
    expect(screen.getByText(/No sender is set up, so this organization sends no email/)).toBeTruthy();
    expect(await screen.findByText(/Not set up: save a sender in Settings → Admin → Email/)).toBeTruthy();
    type(/^From address/, ' mail@acme.com ');
    type('API key', 'secret:RESEND');
    save();
    await waitFor(() => expect(toast.success).toHaveBeenCalledWith('Email settings saved'));
    expect(puts).toEqual([{ expectedVersion: 7, email: RESEND }]);
    expect(EmailFormSchema.parse(puts[0].email)).toEqual(RESEND);
  });

  it('saves an SMTP sender with its host, port, user and password secret', async () => {
    fireEvent.change(await renderLoaded(), { target: { value: 'smtp' } });
    expect(screen.queryByLabelText('API key')).toBeNull();
    type(/^From address/, 'mail@acme.com');
    type(/^Reply-to address/, 'help@acme.com');
    type(/^Host/, 'smtp.acme.com');
    type(/^Port/, '465');
    fireEvent.click(screen.getByLabelText(/TLS from the first byte/));
    type(/^Username/, 'mailer');
    type('Password', 'secret:SMTP_PW');
    save();
    await waitFor(() => expect(puts).toHaveLength(1));
    const smtp = { provider: 'smtp', from: 'mail@acme.com', replyTo: 'help@acme.com', smtp: { host: 'smtp.acme.com', port: 465, secure: true, username: 'mailer', passwordRef: 'secret:SMTP_PW' } };
    expect(puts[0]).toEqual({ expectedVersion: 7, email: smtp });
    expect(EmailFormSchema.parse(puts[0].email)).toEqual(smtp);
  });

  it('shows the stored sender, and the deployment note for its own org', async () => {
    loaded = { ...loaded, email: RESEND, deploymentDefaults: true };
    await renderLoaded();
    expect(screen.getByLabelText(/^From address/)).toHaveProperty('value', 'mail@acme.com');
    expect(screen.getByLabelText('API key')).toHaveProperty('value', 'secret:RESEND');
    cleanup();
    loaded = { ...loaded, email: null, deploymentDefaults: true };
    await renderLoaded();
    expect(screen.getByText(/email goes out through this deployment's sender/)).toBeTruthy();
  });

  it("shows the server's validation issues and keeps the form", async () => {
    putResponse = { status: 400, body: { error: 'Invalid email settings', issues: [{ path: 'from', message: 'Invalid email address' }] } };
    await renderLoaded();
    type(/^From address/, 'not-an-address');
    save();
    expect(await screen.findByText('from: Invalid email address')).toBeTruthy();
    expect(screen.getByText('Invalid email settings')).toBeTruthy();
    expect(screen.getByLabelText(/^From address/)).toHaveProperty('value', 'not-an-address');
  });

  it('offers a reload when someone else saved since', async () => {
    putResponse = { status: 409, body: { error: 'The org config was saved by someone else since you opened this page.' } };
    await renderLoaded();
    save();
    await screen.findByText(/saved by someone else/);
    fireEvent.click(screen.getByRole('button', { name: 'Reload' }));
    await waitFor(() => expect(screen.queryByText(/saved by someone else/)).toBeNull());
  });

  it('sends a test email, and keeps a failed send with dummy credentials on screen', async () => {
    loaded = { ...loaded, email: RESEND };
    status = { configured: true, sender: { source: 'org-config', provider: 'resend', from: 'mail@acme.com' } };
    testResponse = { status: 502, body: { error: 'Sending through resend failed: Resend returned 401' } };
    await renderLoaded();
    fireEvent.click(await screen.findByRole('button', { name: 'Send test email' }));
    await waitFor(() => expect(screen.getByText('Sending through resend failed: Resend returned 401')).toBeTruthy());
    expect(testSends).toBe(1);
    expect(toast.success).not.toHaveBeenCalled();
  });

  it("lets another org save its first version here, since email-link sign-in can't be saved before a sender", async () => {
    loaded = { ...loaded, version: null };
    await renderLoaded();
    expect(screen.getByText(/No sender is set up, so this organization sends no email/)).toBeTruthy();
    type(/^From address/, 'mail@acme.com');
    type('API key', 'secret:RESEND');
    save();
    await waitFor(() => expect(toast.success).toHaveBeenCalledWith('Email settings saved'));
    expect(puts).toEqual([{ expectedVersion: null, email: RESEND }]);
  });

  it("asks the deployment's org for Company & sign-in first when no org config is saved, and edits nothing that does not validate", async () => {
    loaded = { ...loaded, version: null, deploymentDefaults: true };
    render(<EmailSettings />);
    expect(await screen.findByText(/No org config is saved yet, so email goes out through this deployment's sender/)).toBeTruthy();
    expect(screen.queryByRole('button', { name: /^Save$/ })).toBeNull();
    cleanup();
    loaded = { ...loaded, version: 5, error: 'email.from: Invalid email address' };
    render(<EmailSettings />);
    expect((await screen.findByRole('alert')).textContent).toContain("don't validate");
    expect(screen.queryByRole('button', { name: /^Save$/ })).toBeNull();
  });

  it('drops the initial fetch result when the component unmounts before it resolves', async () => {
    // The fetch hangs until we resolve it manually, so unmount wins the race.
    let resolveEmail!: (r: Response) => void;
    vi.stubGlobal('fetch', vi.fn((url: string) => {
      if (String(url) === '/api/admin/email') return new Promise<Response>((res) => { resolveEmail = res; });
      return fakeApi(url);
    }));
    const { unmount } = render(<EmailSettings />);
    // Loading spinner is visible; form hasn't appeared yet.
    expect(screen.getByText('Loading…')).toBeTruthy();
    // Unmount before the fetch settles: no setState should fire after this.
    unmount();
    // Resolve the fetch after unmount — must not throw or produce act() warnings.
    await act(async () => { resolveEmail(json(loaded)); });
    expect(screen.queryByLabelText('Provider')).toBeNull();
  });

  it('ignores an older initial fetch after StrictMode restarts the effect', async () => {
    let resolveFirst!: (r: Response) => void;
    let calls = 0;
    loaded = { ...loaded, email: RESEND };
    vi.stubGlobal('fetch', vi.fn((url: string, init?: RequestInit) => {
      if (url === '/api/admin/email' && ++calls === 1) {
        return new Promise<Response>((resolve) => { resolveFirst = resolve; });
      }
      return fakeApi(url, init);
    }));
    render(<StrictMode><EmailSettings /></StrictMode>);
    expect(await screen.findByLabelText(/^From address/)).toHaveProperty('value', RESEND.from);
    await act(async () => { resolveFirst(json({ ...loaded, email: { ...RESEND, from: 'stale@acme.com' } })); });
    expect(screen.getByLabelText(/^From address/)).toHaveProperty('value', RESEND.from);
  });

  it('can retry a failed initial fetch', async () => {
    // First fetch (initial) hangs; second fetch (triggered by Retry) resolves normally.
    let calls = 0;
    let resolveFirst!: (r: Response) => void;
    vi.stubGlobal('fetch', vi.fn((url: string, init?: RequestInit) => {
      if (String(url) === '/api/admin/email' && (init?.method ?? 'GET') === 'GET') {
        calls++;
        if (calls === 1) return new Promise<Response>((res) => { resolveFirst = res; });
      }
      return fakeApi(url, init);
    }));
    // Load error on first attempt by making fakeApi return an error for GET /api/admin/email.
    // We simulate this by stubbing the second call to return normally via fakeApi.
    render(<EmailSettings />);
    expect(screen.getByText('Loading…')).toBeTruthy();
    // Resolve first (stale) fetch with an error so the Retry button appears.
    resolveFirst(new Response(JSON.stringify({ error: 'timeout' }), { status: 500, headers: { 'Content-Type': 'application/json' } }));
    // Wait for the error to appear; Retry triggers load().
    fireEvent.click(await screen.findByRole('button', { name: 'Retry' }));
    // The user-triggered reload (via load()) should populate the form.
    await screen.findByLabelText('Provider');
    expect(screen.queryByRole('alert')).toBeNull();
  });

  it('reloads after a successful save (post-save reload re-fetches)', async () => {
    loaded = { ...loaded, email: RESEND };
    await renderLoaded();
    save();
    await waitFor(() => expect(toast.success).toHaveBeenCalledWith('Email settings saved'));
    // The form is re-populated from the reload; no stale loadError is shown.
    expect(screen.queryByRole('alert')).toBeNull();
    await waitFor(() => expect(vi.mocked(fetch).mock.calls.filter(([url, init]) =>
      String(url) === '/api/admin/email' && (init?.method ?? 'GET') === 'GET',
    )).toHaveLength(2));
    expect(puts).toHaveLength(1);
  });
});
