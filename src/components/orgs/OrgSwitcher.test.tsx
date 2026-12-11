// @vitest-environment jsdom
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { FONT_CSS_STORAGE_KEY, FONT_SELECTION_STORAGE_KEY } from '@/lib/fonts/css';
import { cleanup, fireEvent, render, screen, waitFor, within } from '@testing-library/react';
import { BrandingProvider } from '@/hooks/useBranding';
import { DEFAULT_BRANDING } from '@/lib/org-config/branding';

/** The header's org switcher over a fake /api/orgs and /api/orgs/active. */

const toast = vi.hoisted(() => ({ success: vi.fn(), error: vi.fn() }));
vi.mock('sonner', () => ({ toast }));

const { OrgSwitcher, resetOrgSwitcherCache } = await import('./OrgSwitcher');

const ORGS = [
  { id: 'o-home', slug: 'example', name: 'Example Co', role: 'member', active: true },
  { id: 'o-acme', slug: 'acme', name: 'Acme', role: 'owner', active: false },
];

const INVITE = { id: 'i-1', orgId: 'o-globex', orgName: 'Globex', role: 'admin', expiresAt: '2026-11-27T00:00:00.000Z' };

let canSwitch: boolean;
let orgs: typeof ORGS;
let invites: (typeof INVITE)[];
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
  if (url === '/api/orgs' && method === 'GET') return json({ orgs, activeOrgId: 'o-home', canSwitch, invites });
  if (refuse) return json({ error: refuse.error }, refuse.status);
  if (url === '/api/orgs/invites/i-1/accept' && method === 'POST') {
    invites = [];
    orgs = [...orgs, { id: 'o-globex', slug: 'globex', name: 'Globex', role: 'admin', active: false }];
    return json({ joined: { orgId: 'o-globex', role: 'admin' } });
  }
  if (url === '/api/orgs/invites/i-1/decline' && method === 'POST') {
    invites = [];
    return json({ ok: true });
  }
  if (url === '/api/orgs/active' && method === 'POST') return json({ activeOrgId: body.orgId });
  if (url === '/api/orgs' && method === 'POST') return json({ org: { id: 'o-new', slug: 'new-co', name: body.name } }, 201);
  throw new Error('unexpected ' + method + ' ' + url);
}

beforeEach(() => {
  resetOrgSwitcherCache();
  canSwitch = true;
  orgs = ORGS;
  invites = [];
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

// Radix measures its popper; jsdom has no ResizeObserver.
beforeEach(() => vi.stubGlobal('ResizeObserver', class { observe() {} unobserve() {} disconnect() {} }));

async function openMenu(name = 'Organization: Example Co', variant: 'header' | 'sidebar' = 'header') {
  render(<OrgSwitcher variant={variant} />);
  const trigger = await screen.findByRole('button', { name });
  fireEvent.keyDown(trigger, { key: 'Enter' });
  await screen.findByRole('menu');
}

describe('OrgSwitcher', () => {
  it('renders nothing when the user may not switch', async () => {
    canSwitch = false;
    const { container } = render(<OrgSwitcher />);
    await waitFor(() => expect(requests).toHaveLength(1));
    expect(container.innerHTML).toBe('');
  });

  it('renders nothing in the sidebar when the user may not switch', async () => {
    canSwitch = false;
    const { container } = render(<OrgSwitcher variant="sidebar" />);
    await waitFor(() => expect(requests).toHaveLength(1));
    expect(container.innerHTML).toBe('');
  });

  it('renders the fallback once the server says the user may not switch', async () => {
    canSwitch = false;
    render(<OrgSwitcher variant="sidebar" fallback={<a href="/settings">Settings</a>} />);
    expect((await screen.findByRole('link', { name: 'Settings' })).getAttribute('href')).toBe('/settings');
  });

  it('renders the fallback while the list loads, then swaps it for the switcher', async () => {
    render(<OrgSwitcher variant="sidebar" fallback={<a href="/settings">Settings</a>} />);
    expect(screen.getByRole('link', { name: 'Settings' })).toBeTruthy();
    await screen.findByRole('button', { name: 'Organization: Example Co' });
    expect(screen.queryByRole('link', { name: 'Settings' })).toBeNull();
  });

  it("puts the app's Settings in the sidebar menu, under New organization", async () => {
    await openMenu('Organization: Example Co', 'sidebar');
    expect(screen.getAllByRole('menuitem').map((i) => i.textContent)).toEqual([
      'Example Co (current)Member',
      '',
      'AcmeOwner',
      'New organization…',
      'Settings',
    ]);
    expect(screen.getByRole('menuitem', { name: 'Settings' }).getAttribute('href')).toBe('/settings');
  });

  it("shows the org's mark in place of the building glyph in the sidebar", async () => {
    render(<OrgSwitcher variant="sidebar" />);
    const trigger = await screen.findByRole('button', { name: 'Organization: Example Co' });
    expect(trigger.querySelector('.lucide-building2')).toBeNull();
    expect(trigger.textContent).toBe('EExample Co');
    expect(trigger.className).toContain('w-full');
  });

  it.each([
    ['🚀 Labs', '🚀'],
    ['🇯🇵 Team', '🇯🇵'],
    ['👩‍💻 Lab', '👩‍💻'],
  ])("takes the first whole character of %s for the mark", async (name, initial) => {
    orgs = [{ ...ORGS[0], name }];
    render(<OrgSwitcher variant="sidebar" collapsed />);
    const trigger = await screen.findByRole('button', { name: `Organization: ${name}` });
    expect(trigger.querySelector('[aria-hidden]')?.textContent).toBe(initial);
  });

  it('shows only the mark in the rail, the name left to screen readers', async () => {
    render(<OrgSwitcher variant="sidebar" collapsed />);
    const trigger = await screen.findByRole('button', { name: 'Organization: Example Co' });
    expect(trigger.querySelector('[aria-hidden]')?.textContent).toBe('E');
    expect(screen.getByText('Example Co').className).toContain('sr-only');
    expect(trigger.querySelector('.lucide-chevrons-up-down')).toBeNull();
  });

  it("shows the org's mark in the header too", async () => {
    render(<OrgSwitcher />);
    const trigger = await screen.findByRole('button', { name: 'Organization: Example Co' });
    expect(trigger.querySelector('.lucide-building2')).toBeNull();
    expect(trigger.textContent).toBe('EExample Co');
  });

  it('lists the orgs with the active one checked, and the links', async () => {
    await openMenu();
    const items = screen.getAllByRole('menuitem');
    expect(items.map((i) => i.textContent)).toEqual(['Example Co (current)Member', '', 'AcmeOwner', 'New organization…']);
    expect(items[0].querySelector('svg')?.getAttribute('class')).not.toContain('invisible');
    expect(items[2].querySelector('svg')?.getAttribute('class')).toContain('invisible');
    expect(screen.getByRole('menuitem', { name: 'New organization…' }).getAttribute('href')).toBe('/settings/organizations#new');
    // The gear on the active org's row replaces "Your organizations".
    expect(screen.getByRole('menuitem', { name: 'Example Co settings' }).getAttribute('href')).toBe('/settings?tab=organization');
    expect(screen.queryByRole('menuitem', { name: 'Your organizations' })).toBeNull();
    // The header has its own Settings button.
    expect(screen.queryByRole('menuitem', { name: 'Settings' })).toBeNull();
  });

  it('switches and reloads at /', async () => {
    await openMenu();
    fireEvent.click(screen.getByRole('menuitem', { name: /Acme/ }));
    await waitFor(() => expect(assign).toHaveBeenCalledWith('/'));
    expect(requests.at(-1)).toEqual({ method: 'POST', url: '/api/orgs/active', body: { orgId: 'o-acme' } });
  });

  it('clears the queued prompt and cached fonts before reloading after a switch, keeping other preferences', async () => {
    seedOrgState();
    await openMenu();
    fireEvent.click(screen.getByRole('menuitem', { name: /Acme/ }));
    await waitFor(() => expect(assign).toHaveBeenCalled());
    expectOrgStateClearedAtNavigation();
    expect(toast.error).not.toHaveBeenCalled();
  });

  it('keeps the queued prompt and cached fonts when the switch is refused', async () => {
    seedOrgState();
    refuse = { status: 404, error: 'Organization not found' };
    await openMenu();
    fireEvent.click(screen.getByRole('menuitem', { name: /Acme/ }));
    await waitFor(() => expect(toast.error).toHaveBeenCalled());
    expectOrgStateKept();
  });

  it('still reloads after a switch when removeItem throws', async () => {
    vi.spyOn(Storage.prototype, 'removeItem').mockImplementation(() => {
      throw new DOMException('denied', 'SecurityError');
    });
    await openMenu();
    fireEvent.click(screen.getByRole('menuitem', { name: /Acme/ }));
    await waitFor(() => expect(assign).toHaveBeenCalledWith('/'));
    expect(toast.error).not.toHaveBeenCalled();
  });

  it('still reloads after a switch when reading localStorage throws', async () => {
    await openMenu();
    assign.mockImplementation(() => {}); // the default mock reads storage, which is blocked here
    vi.spyOn(window, 'localStorage', 'get').mockImplementation(() => {
      throw new DOMException('denied', 'SecurityError');
    });
    fireEvent.click(screen.getByRole('menuitem', { name: /Acme/ }));
    await waitFor(() => expect(assign).toHaveBeenCalledWith('/'));
    expect(toast.error).not.toHaveBeenCalled();
  });

  it("doesn't switch to the org already active", async () => {
    await openMenu();
    fireEvent.click(screen.getByRole('menuitem', { name: /^Example Co \(current\)/ }));
    expect(requests.filter((r) => r.method === 'POST')).toEqual([]);
  });

  it("shows the server's refusal and stays", async () => {
    refuse = { status: 404, error: 'Organization not found' };
    await openMenu();
    fireEvent.click(screen.getByRole('menuitem', { name: /Acme/ }));
    await waitFor(() => expect(toast.error).toHaveBeenCalledWith('Organization not found'));
    expect(assign).not.toHaveBeenCalled();
  });
});

describe("OrgSwitcher: the org's branding logo", () => {
  const LOGO = 'https://acme.example/logo.png';
  // As the root layout provides it: the branding of the org the user acts in.
  const renderBranded = (ui: React.ReactElement, logoUrl: string | null = LOGO) =>
    render(<BrandingProvider value={{ ...DEFAULT_BRANDING, source: 'org-config', logoUrl }}>{ui}</BrandingProvider>);

  it.each([
    ['the sidebar', { variant: 'sidebar' }],
    ['the rail', { variant: 'sidebar', collapsed: true }],
    ['the header', {}],
  ] as const)("shows the logo an admin set as the org's mark in %s, not its initial", async (_, props) => {
    renderBranded(<OrgSwitcher {...props} />);
    const trigger = await screen.findByRole('button', { name: 'Organization: Example Co' });
    const mark = trigger.querySelector('[data-slot="org-mark"]')!;
    expect(mark.tagName).toBe('IMG');
    expect(mark.getAttribute('src')).toBe(LOGO);
    // Only the name (shown, or for screen readers in the rail): no "E" tile as well.
    expect(trigger.textContent).toBe('Example Co');
  });

  it("fits the rail's logo inside its 36px button", async () => {
    renderBranded(<OrgSwitcher variant="sidebar" collapsed />);
    const trigger = await screen.findByRole('button', { name: 'Organization: Example Co' });
    expect(trigger.querySelector('img')!.getAttribute('class')).toContain('max-w-7');
  });

  it('shows the initial when no logo is set', async () => {
    renderBranded(<OrgSwitcher variant="sidebar" />, null);
    const trigger = await screen.findByRole('button', { name: 'Organization: Example Co' });
    expect(trigger.querySelector('img')).toBeNull();
    expect(trigger.querySelector('[data-slot="org-mark"]')!.textContent).toBe('E');
  });

  it("falls back to the initial when the logo can't load", async () => {
    renderBranded(<OrgSwitcher variant="sidebar" />);
    const trigger = await screen.findByRole('button', { name: 'Organization: Example Co' });
    fireEvent.error(trigger.querySelector('img')!);
    expect(trigger.querySelector('img')).toBeNull();
    expect(trigger.querySelector('[data-slot="org-mark"]')!.textContent).toBe('E');
  });
});

describe('OrgSwitcher: invitations', () => {
  beforeEach(() => {
    invites = [INVITE];
  });

  it('lists open invitations with Accept and Decline, and counts them on the trigger', async () => {
    await openMenu('Organization: Example Co, 1 invitation');
    expect(screen.getByText('Invitations')).toBeTruthy();
    const group = screen.getByRole('group', { name: 'Globex' });
    expect(within(group).getByRole('menuitem', { name: 'Accept invitation to Globex' })).toBeTruthy();
    expect(within(group).getByRole('menuitem', { name: 'Decline invitation to Globex' })).toBeTruthy();
  });

  it('accepts without switching, then lists the org; switching is offered and goes through the switch', async () => {
    await openMenu('Organization: Example Co, 1 invitation');
    fireEvent.click(screen.getByRole('menuitem', { name: 'Accept invitation to Globex' }));
    await waitFor(() => expect(toast.success).toHaveBeenCalled());
    expect(requests.find((r) => r.method === 'POST')).toEqual({ method: 'POST', url: '/api/orgs/invites/i-1/accept', body: undefined });
    expect(assign).not.toHaveBeenCalled();

    // The list is read again: no invitation left, and the org is there to switch to.
    await screen.findByRole('button', { name: 'Organization: Example Co' });
    expect(requests.filter((r) => r.url === '/api/orgs' && r.method === 'GET')).toHaveLength(2);

    const [message, options] = toast.success.mock.calls[0] as [string, { action: { label: string; onClick: () => void } }];
    expect(message).toBe('Joined Globex');
    expect(options.action.label).toBe('Switch');
    options.action.onClick();
    await waitFor(() => expect(assign).toHaveBeenCalledWith('/'));
    expect(requests.at(-1)).toEqual({ method: 'POST', url: '/api/orgs/active', body: { orgId: 'o-globex' } });
  });

  it("shows a refused accept's reason and re-reads the list", async () => {
    refuse = { status: 410, error: 'This invitation has expired. Ask an admin of the organization to resend it.' };
    await openMenu('Organization: Example Co, 1 invitation');
    fireEvent.click(screen.getByRole('menuitem', { name: 'Accept invitation to Globex' }));
    await waitFor(() => expect(toast.error).toHaveBeenCalledWith('This invitation has expired. Ask an admin of the organization to resend it.'));
    await waitFor(() => expect(requests.filter((r) => r.url === '/api/orgs' && r.method === 'GET')).toHaveLength(2));
    expect(toast.success).not.toHaveBeenCalled();
  });

  it('declines, and the invitation goes', async () => {
    await openMenu('Organization: Example Co, 1 invitation');
    fireEvent.click(screen.getByRole('menuitem', { name: 'Decline invitation to Globex' }));
    await waitFor(() => expect(toast.success).toHaveBeenCalledWith('Declined Globex'));
    expect(requests.find((r) => r.method === 'POST')?.url).toBe('/api/orgs/invites/i-1/decline');
    await screen.findByRole('button', { name: 'Organization: Example Co' });
  });
});
