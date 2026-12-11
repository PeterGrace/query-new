// @vitest-environment jsdom
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { FONT_CSS_STORAGE_KEY, FONT_SELECTION_STORAGE_KEY } from '@/lib/fonts/css';
import { cleanup, fireEvent, render, screen, waitFor } from '@testing-library/react';

/** "Your organizations" over a fake /api/orgs and /api/orgs/active: the list, switching and creating. */

const toast = vi.hoisted(() => ({ success: vi.fn(), error: vi.fn() }));
vi.mock('sonner', () => ({ toast }));

const { OrganizationsManager } = await import('./OrganizationsManager');

const ORGS = [
  { id: 'o-home', slug: 'example', name: 'Example Co', role: 'member', active: true },
  { id: 'o-acme', slug: 'acme', name: 'Acme', role: 'owner', active: false },
];

let canSwitch: boolean;
let requests: { method: string; url: string; body?: unknown }[];
let refuse: { status: number; error: string } | null;
const assign = vi.fn();

const ORG_KEYS = ['queued-prompt', FONT_CSS_STORAGE_KEY, FONT_SELECTION_STORAGE_KEY] as const;
/** localStorage at the moment of navigation; asserted outside the mock so a failure can't be swallowed by the UI's catch. */
let atNavigation: Record<string, string | null> | null;

function seedOrgState() {
  for (const key of ORG_KEYS) localStorage.setItem(key, `from org A: ${key}`);
  localStorage.setItem('theme', 'dark');
}

function expectOrgStateClearedAtNavigation() {
  expect(assign).toHaveBeenCalledExactlyOnceWith('/');
  expect(atNavigation).toEqual({ 'queued-prompt': null, [FONT_CSS_STORAGE_KEY]: null, [FONT_SELECTION_STORAGE_KEY]: null, theme: 'dark' });
}

function expectOrgStateKept() {
  for (const key of ORG_KEYS) expect(localStorage.getItem(key)).toBe(`from org A: ${key}`);
  expect(assign).not.toHaveBeenCalled();
}

function json(body: unknown, status = 200) {
  return new Response(JSON.stringify(body), { status, headers: { 'Content-Type': 'application/json' } });
}

async function fakeApi(input: RequestInfo | URL, init?: RequestInit): Promise<Response> {
  const url = String(input);
  const method = init?.method ?? 'GET';
  const body = init?.body ? JSON.parse(String(init.body)) : undefined;
  requests.push({ method, url, body });
  if (url === '/api/orgs' && method === 'GET') return json({ orgs: ORGS, activeOrgId: 'o-home', canSwitch });
  if (refuse) return json({ error: refuse.error }, refuse.status);
  if (url === '/api/orgs/active' && method === 'POST') return json({ activeOrgId: body.orgId });
  if (url === '/api/orgs' && method === 'POST') return json({ org: { id: 'o-new', slug: 'new-co', name: body.name } }, 201);
  throw new Error('unexpected ' + method + ' ' + url);
}

beforeEach(() => {
  canSwitch = true;
  requests = [];
  refuse = null;
  atNavigation = null;
  assign.mockReset();
  assign.mockImplementation(() => {
    atNavigation = Object.fromEntries([...ORG_KEYS, 'theme'].map((key) => [key, localStorage.getItem(key)]));
  });
  localStorage.clear();
  vi.stubGlobal('fetch', vi.fn(fakeApi));
  vi.stubGlobal('location', { ...window.location, assign });
  toast.success.mockClear();
  toast.error.mockClear();
});

afterEach(() => {
  cleanup();
  vi.restoreAllMocks();
  vi.unstubAllGlobals();
});

async function renderPage() {
  render(<OrganizationsManager />);
  await screen.findByText('Acme');
}

describe('OrganizationsManager', () => {
  it('lists the orgs with slug and role, marks the current one, and offers Switch for the others', async () => {
    await renderPage();
    expect(screen.getByText('Current')).toBeTruthy();
    expect(screen.getByText('example · Member')).toBeTruthy();
    expect(screen.getByText('acme · Owner')).toBeTruthy();
    expect(screen.getAllByRole('button', { name: /^Switch to/ }).map((b) => b.getAttribute('aria-label'))).toEqual(['Switch to Acme']);
  });

  it('offers no Switch when the user may not switch', async () => {
    canSwitch = false;
    await renderPage();
    expect(screen.queryAllByRole('button', { name: /^Switch to/ })).toEqual([]);
  });

  it('switches and reloads at /', async () => {
    await renderPage();
    fireEvent.click(screen.getByRole('button', { name: 'Switch to Acme' }));
    await waitFor(() => expect(assign).toHaveBeenCalledWith('/'));
    expect(requests.at(-1)).toEqual({ method: 'POST', url: '/api/orgs/active', body: { orgId: 'o-acme' } });
  });

  it('clears the queued prompt and cached fonts before reloading after a switch, keeping other preferences', async () => {
    seedOrgState();
    await renderPage();
    fireEvent.click(screen.getByRole('button', { name: 'Switch to Acme' }));
    await waitFor(() => expect(assign).toHaveBeenCalled());
    expectOrgStateClearedAtNavigation();
    expect(toast.error).not.toHaveBeenCalled();
  });

  it('keeps the queued prompt and cached fonts when a switch is refused', async () => {
    seedOrgState();
    refuse = { status: 404, error: 'Organization not found' };
    await renderPage();
    fireEvent.click(screen.getByRole('button', { name: 'Switch to Acme' }));
    await waitFor(() => expect(toast.error).toHaveBeenCalled());
    expectOrgStateKept();
  });

  it('still reloads after a switch when removeItem throws', async () => {
    vi.spyOn(Storage.prototype, 'removeItem').mockImplementation(() => {
      throw new DOMException('denied', 'SecurityError');
    });
    await renderPage();
    fireEvent.click(screen.getByRole('button', { name: 'Switch to Acme' }));
    await waitFor(() => expect(assign).toHaveBeenCalledWith('/'));
    expect(toast.error).not.toHaveBeenCalled();
  });

  it('still reloads after a switch when reading localStorage throws', async () => {
    await renderPage();
    assign.mockImplementation(() => {}); // the default mock reads storage, which is blocked here
    vi.spyOn(window, 'localStorage', 'get').mockImplementation(() => {
      throw new DOMException('denied', 'SecurityError');
    });
    fireEvent.click(screen.getByRole('button', { name: 'Switch to Acme' }));
    await waitFor(() => expect(assign).toHaveBeenCalledWith('/'));
    expect(toast.error).not.toHaveBeenCalled();
  });

  it('clears the queued prompt and cached fonts before reloading after a create, keeping other preferences', async () => {
    seedOrgState();
    await renderPage();
    fireEvent.change(screen.getByLabelText('Name'), { target: { value: 'New Co' } });
    fireEvent.click(screen.getByRole('button', { name: 'Create organization' }));
    await waitFor(() => expect(assign).toHaveBeenCalled());
    expectOrgStateClearedAtNavigation();
    expect(screen.queryByRole('alert')).toBeNull();
  });

  it('keeps the queued prompt and cached fonts when a create is refused', async () => {
    seedOrgState();
    refuse = { status: 409, error: 'That URL is taken' };
    await renderPage();
    fireEvent.change(screen.getByLabelText('Name'), { target: { value: 'Acme' } });
    fireEvent.click(screen.getByRole('button', { name: 'Create organization' }));
    await screen.findByRole('alert');
    expectOrgStateKept();
  });

  it('still reloads after a create when removeItem throws', async () => {
    vi.spyOn(Storage.prototype, 'removeItem').mockImplementation(() => {
      throw new DOMException('denied', 'SecurityError');
    });
    await renderPage();
    fireEvent.change(screen.getByLabelText('Name'), { target: { value: 'New Co' } });
    fireEvent.click(screen.getByRole('button', { name: 'Create organization' }));
    await waitFor(() => expect(assign).toHaveBeenCalledWith('/'));
    expect(screen.queryByRole('alert')).toBeNull();
  });

  it('still reloads after a create when reading localStorage throws', async () => {
    await renderPage();
    assign.mockImplementation(() => {}); // the default mock reads storage, which is blocked here
    vi.spyOn(window, 'localStorage', 'get').mockImplementation(() => {
      throw new DOMException('denied', 'SecurityError');
    });
    fireEvent.change(screen.getByLabelText('Name'), { target: { value: 'New Co' } });
    fireEvent.click(screen.getByRole('button', { name: 'Create organization' }));
    await waitFor(() => expect(assign).toHaveBeenCalledWith('/'));
    expect(screen.queryByRole('alert')).toBeNull();
  });

  it('toasts a refused switch', async () => {
    refuse = { status: 404, error: 'Organization not found' };
    await renderPage();
    fireEvent.click(screen.getByRole('button', { name: 'Switch to Acme' }));
    await waitFor(() => expect(toast.error).toHaveBeenCalledWith('Organization not found'));
    expect(assign).not.toHaveBeenCalled();
  });

  it('shows the default URL, creates the org and reloads into it', async () => {
    await renderPage();
    fireEvent.change(screen.getByLabelText('Name'), { target: { value: 'New Co' } });
    expect(screen.getByLabelText('URL (optional)').getAttribute('placeholder')).toBe('new-co');
    fireEvent.click(screen.getByRole('button', { name: 'Create organization' }));
    await waitFor(() => expect(assign).toHaveBeenCalledWith('/'));
    expect(requests.at(-1)).toEqual({ method: 'POST', url: '/api/orgs', body: { name: 'New Co' } });
  });

  it('sends a given URL and shows the server refusal inline', async () => {
    refuse = { status: 409, error: 'That URL is taken' };
    await renderPage();
    fireEvent.change(screen.getByLabelText('Name'), { target: { value: 'Acme' } });
    fireEvent.change(screen.getByLabelText('URL (optional)'), { target: { value: ' acme ' } });
    fireEvent.click(screen.getByRole('button', { name: 'Create organization' }));
    expect((await screen.findByRole('alert')).textContent).toBe('That URL is taken');
    expect(requests.at(-1)).toEqual({ method: 'POST', url: '/api/orgs', body: { name: 'Acme', slug: 'acme' } });
    expect(assign).not.toHaveBeenCalled();
    expect((screen.getByLabelText('Name') as HTMLInputElement).value).toBe('Acme');
  });

  it('focuses the create form when opened at #new', async () => {
    window.history.replaceState(null, '', '#new');
    vi.stubGlobal('location', { ...window.location, hash: '#new', assign });
    await renderPage();
    await waitFor(() => expect(document.activeElement).toBe(screen.getByLabelText('Name')));
    window.history.replaceState(null, '', '#');
  });
});
