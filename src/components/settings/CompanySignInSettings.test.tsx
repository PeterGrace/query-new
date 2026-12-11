// @vitest-environment jsdom
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { cleanup, fireEvent, render, screen, waitFor, within } from '@testing-library/react';

/** Company & sign-in form over a fake /api/admin/company and /api/admin/org-secrets. */

const toast = vi.hoisted(() => ({ success: vi.fn(), error: vi.fn() }));
vi.mock('sonner', () => ({ toast }));

const { CompanySignInSettings } = await import('./CompanySignInSettings');

interface Loaded {
  version: number | null;
  packOwned: boolean;
  signIn: { displayName?: string; allowedEmailDomains: string[]; providers: Record<string, string>[] } | null;
  error: string | null;
  leftOut: string[];
  deploymentSignIn: boolean;
  email: string;
}

let loaded: Loaded;
let putResponse: { status: number; body: unknown };
let puts: Record<string, unknown>[];

function json(body: unknown, status = 200) {
  return new Response(JSON.stringify(body), { status, headers: { 'Content-Type': 'application/json' } });
}

async function fakeApi(input: RequestInfo | URL, init?: RequestInit): Promise<Response> {
  const url = String(input);
  const method = init?.method ?? 'GET';
  if (url === '/api/admin/org-secrets') {
    return json({ available: true, secrets: [{ name: 'GOOGLE_SECRET', updatedAt: '2026-11-01T00:00:00Z' }], referencedNames: [] });
  }
  if (url === '/api/admin/company' && method === 'GET') return json(loaded);
  if (url === '/api/admin/company' && method === 'PUT') {
    puts.push(JSON.parse(String(init?.body)));
    return json(putResponse.body, putResponse.status);
  }
  throw new Error(`unexpected ${method} ${url}`);
}

beforeEach(() => {
  loaded = {
    version: 7,
    packOwned: false,
    signIn: { displayName: 'Acme', allowedEmailDomains: ['acme.com'], providers: [] },
    error: null,
    leftOut: [],
    deploymentSignIn: true,
    email: 'ann@acme.com',
  };
  putResponse = { status: 200, body: { version: 8 } };
  puts = [];
  vi.stubGlobal('fetch', vi.fn(fakeApi));
});

afterEach(() => {
  cleanup();
  vi.unstubAllGlobals();
  toast.success.mockClear();
});

async function renderLoaded() {
  render(<CompanySignInSettings />);
  return screen.findByLabelText('Company name');
}

describe('CompanySignInSettings', () => {
  it('shows the stored values and saves edits against the loaded version', async () => {
    const name = await renderLoaded();
    expect(name).toHaveProperty('value', 'Acme');
    expect(screen.getByLabelText('Allowed email domains')).toHaveProperty('value', 'acme.com');
    expect(screen.queryByText(/pack will no longer re-sync/)).toBeNull();

    fireEvent.change(name, { target: { value: 'Acme Corp' } });
    fireEvent.change(screen.getByLabelText('Allowed email domains'), { target: { value: 'acme.com, acme.io' } });
    fireEvent.click(screen.getByRole('button', { name: /^Save$/ }));

    await waitFor(() => expect(toast.success).toHaveBeenCalled());
    expect(puts).toEqual([
      { expectedVersion: 7, signIn: { displayName: 'Acme Corp', allowedEmailDomains: ['acme.com', 'acme.io'], providers: [] } },
    ]);
  });

  it('omits a cleared company name', async () => {
    fireEvent.change(await renderLoaded(), { target: { value: '  ' } });
    fireEvent.click(screen.getByRole('button', { name: /^Save$/ }));
    await waitFor(() => expect(puts).toHaveLength(1));
    expect(puts[0].signIn).not.toHaveProperty('displayName');
  });

  it('adds a Google method with a client secret chosen from the org secrets', async () => {
    await renderLoaded();
    fireEvent.click(screen.getByRole('button', { name: /Add sign-in method/ }));
    const method = screen.getByRole('group', { name: 'Sign-in method 1' });
    expect(within(method).getByRole('link', { name: 'Manage secrets' }).getAttribute('href')).toBe('/settings/admin/secrets');
    fireEvent.change(within(method).getByLabelText('Client ID'), { target: { value: ' google-id ' } });
    fireEvent.change(within(method).getByLabelText('Client secret'), { target: { value: 'secret:GOOGLE_SECRET' } });
    fireEvent.click(screen.getByRole('button', { name: /^Save$/ }));
    await waitFor(() => expect(puts).toHaveLength(1));
    expect(puts[0].signIn).toMatchObject({
      providers: [{ type: 'google', clientId: 'google-id', clientSecretRef: 'secret:GOOGLE_SECRET' }],
    });
  });

  it('switches a method type, keeping the client id and secret, and removes methods', async () => {
    loaded.signIn!.providers = [{ type: 'google', clientId: 'cid', clientSecretRef: 'secret:GOOGLE_SECRET' }, { type: 'dev' }];
    await renderLoaded();
    const first = screen.getByRole('group', { name: 'Sign-in method 1' });
    fireEvent.change(within(first).getByLabelText('Sign-in method 1 type'), { target: { value: 'oidc' } });
    fireEvent.change(within(first).getByLabelText(/Issuer URL/), { target: { value: 'https://acme.okta.com' } });
    fireEvent.click(screen.getByRole('button', { name: 'Remove Sign-in method 2' }));
    fireEvent.click(screen.getByRole('button', { name: /^Save$/ }));
    await waitFor(() => expect(puts).toHaveLength(1));
    // The blank optional label is left out rather than sent empty.
    expect((puts[0].signIn as { providers: unknown }).providers).toEqual([
      { type: 'oidc', issuer: 'https://acme.okta.com', clientId: 'cid', clientSecretRef: 'secret:GOOGLE_SECRET' },
    ]);
  });

  it('keeps a stored reference that is not an org secret, and a method type the form does not know as stored', async () => {
    const unknown = { type: 'future-method', setting: 'x' };
    loaded.signIn!.providers = [{ type: 'google', clientId: 'cid', clientSecretRef: 'env:AUTH_GOOGLE_SECRET' }, unknown];
    await renderLoaded();
    expect(screen.getByRole('option', { name: 'env:AUTH_GOOGLE_SECRET (not an org secret)' })).toBeTruthy();
    expect(screen.getByText(/future-method \(not supported yet/)).toBeTruthy();
    fireEvent.click(screen.getByRole('button', { name: /^Save$/ }));
    await waitFor(() => expect(puts).toHaveLength(1));
    expect((puts[0].signIn as { providers: unknown }).providers).toEqual([
      { type: 'google', clientId: 'cid', clientSecretRef: 'env:AUTH_GOOGLE_SECRET' },
      unknown,
    ]);
  });

  it('adds an email-link method, which takes no settings, and removes a stored one', async () => {
    loaded.signIn!.providers = [{ type: 'email-link' }];
    await renderLoaded();
    const stored = screen.getByRole('group', { name: 'Sign-in method 1' });
    expect(within(stored).getByLabelText('Sign-in method 1 type')).toHaveProperty('value', 'email-link');
    expect(within(stored).getByText(/while email is configured/)).toBeTruthy();
    fireEvent.click(screen.getByRole('button', { name: 'Remove Sign-in method 1' }));

    fireEvent.click(screen.getByRole('button', { name: /Add sign-in method/ }));
    const added = screen.getByRole('group', { name: 'Sign-in method 1' });
    fireEvent.change(within(added).getByLabelText('Sign-in method 1 type'), { target: { value: 'email-link' } });
    expect(within(added).queryByRole('textbox')).toBeNull();
    fireEvent.click(screen.getByRole('button', { name: /^Save$/ }));
    await waitFor(() => expect(puts).toHaveLength(1));
    expect((puts[0].signIn as { providers: unknown }).providers).toEqual([{ type: 'email-link' }]);
  });

  it('warns that saving removes the stored sign-in methods the server leaves out', async () => {
    loaded.leftOut = ['auth.providers[1] left out (oidc, issuer https://acme.okta.com): an oidc clientSecretRef must be a "secret:NAME" ref or env:AUTH_OIDC_SECRET'];
    await renderLoaded();
    expect(screen.getByText(/saving here removes them/)).toBeTruthy();
    expect(screen.getByText(/^auth\.providers\[1\] left out \(oidc, issuer https:\/\/acme\.okta\.com\): /)).toBeTruthy();
  });

  it('warns that saving with every stored method left out and none listed applies the AUTH_* settings', async () => {
    loaded.leftOut = ['auth.providers[0] left out (oidc, issuer https://acme.okta.com): an oidc clientSecretRef must be a "secret:NAME" ref or env:AUTH_OIDC_SECRET'];
    await renderLoaded();
    const envFallback = /saving here removes them\..*With none listed, the deployment's AUTH_\* settings apply once you save\./;
    expect(screen.getByText(envFallback)).toBeTruthy();
    // Once a method is listed the saved list isn't empty, so the env fallback doesn't apply.
    fireEvent.click(screen.getByRole('button', { name: /Add sign-in method/ }));
    expect(screen.getByText(/saving here removes them/)).toBeTruthy();
    expect(screen.queryByText(envFallback)).toBeNull();
  });

  it("warns that saving with every stored method left out and none listed leaves another org without sign-in", async () => {
    loaded.deploymentSignIn = false;
    loaded.leftOut = ['auth.providers[0] left out (oidc, issuer https://acme.okta.com): an oidc clientSecretRef must be a "secret:NAME" ref or env:AUTH_OIDC_SECRET'];
    await renderLoaded();
    const notice = screen.getByText(/saving here removes them/).textContent;
    expect(notice).toContain("With none listed, this organization has no sign-in method once you save: the deployment's AUTH_* settings don't apply to it.");
    expect(notice).not.toContain('settings apply');
  });

  it("says the deployment's AUTH_* settings apply with no method listed, for the deployment's org", async () => {
    await renderLoaded();
    expect(screen.getByText(/With none listed, the deployment's AUTH_\* settings apply, for the allowed domains only\./)).toBeTruthy();
  });

  it("asks another org to list a method, since the deployment's AUTH_* settings don't apply to it", async () => {
    loaded.deploymentSignIn = false;
    await renderLoaded();
    expect(screen.getByText(/List at least one: the deployment's AUTH_\* settings don't apply to this organization\./)).toBeTruthy();
    expect(screen.queryByText(/With none listed, the deployment's AUTH_\* settings apply/)).toBeNull();
  });

  it('does not mention the AUTH_* settings in the left-out notice while a stored method remains', async () => {
    loaded.signIn!.providers = [{ type: 'dev' }];
    loaded.leftOut = ['auth.providers[1] left out (oidc, issuer https://acme.okta.com): an oidc clientSecretRef must be a "secret:NAME" ref or env:AUTH_OIDC_SECRET'];
    await renderLoaded();
    expect(screen.getByText(/saving here removes them/).textContent).not.toContain('AUTH_*');
  });

  it('says saving is refused, not that the AUTH_* settings apply, when no method and no domain is listed', async () => {
    loaded.leftOut = ['auth.providers[0] left out (oidc, issuer https://acme.okta.com): an oidc clientSecretRef must be a "secret:NAME" ref or env:AUTH_OIDC_SECRET'];
    await renderLoaded();
    fireEvent.change(screen.getByLabelText('Allowed email domains'), { target: { value: '' } });
    const notice = screen.getByText(/saving here removes them/).textContent;
    expect(notice).toContain('With no allowed domains either, saving is refused until you add an allowed domain.');
    expect(notice).not.toContain('AUTH_*');
  });

  it('shows no left-out notice when the server leaves nothing out', async () => {
    await renderLoaded();
    expect(screen.queryByText(/saving here removes them/)).toBeNull();
  });

  it('says saving makes a pack-owned config admin-owned', async () => {
    loaded.packOwned = true;
    await renderLoaded();
    expect(screen.getByText(/Saving makes this config admin-owned; the pack will no longer re-sync/)).toBeTruthy();
  });

  it('warns before a save that drops your own domain, and shows the server refusal', async () => {
    await renderLoaded();
    fireEvent.change(screen.getByLabelText('Allowed email domains'), { target: { value: 'acme.io' } });
    expect(screen.getByText(/Your own domain \(acme.com\) isn't listed/)).toBeTruthy();
    putResponse = { status: 400, body: { error: 'Your email (ann@acme.com) is not on the allowed domains (acme.io), so you could not sign in after saving.' } };
    fireEvent.click(screen.getByRole('button', { name: /^Save$/ }));
    expect((await screen.findByRole('alert')).textContent).toContain('could not sign in after saving');
    expect(screen.queryByRole('button', { name: 'Reload' })).toBeNull();
  });

  it('saves a consumer email domain only once the admin confirms admitting everyone on it', async () => {
    loaded = { ...loaded, version: null, signIn: { allowedEmailDomains: [], providers: [] }, email: 'boss@gmail.com' };
    putResponse = { status: 200, body: { version: 1 } };
    await renderLoaded();
    fireEvent.change(screen.getByLabelText('Allowed email domains'), { target: { value: 'Gmail.com' } });
    expect(screen.getByText(/gmail\.com is a consumer email domain/)).toBeTruthy();
    const save = screen.getByRole('button', { name: /^Save$/ });
    expect(save).toHaveProperty('disabled', true);
    fireEvent.click(screen.getByLabelText('Allow anyone with an address on gmail.com to sign in'));
    fireEvent.click(save);
    await waitFor(() => expect(puts).toHaveLength(1));
    expect(puts[0]).toMatchObject({ allowConsumerDomain: true, signIn: { allowedEmailDomains: ['Gmail.com'] } });
  });

  it('asks again for a consumer domain after the domains change', async () => {
    await renderLoaded();
    const domains = screen.getByLabelText('Allowed email domains');
    fireEvent.change(domains, { target: { value: 'acme.com, gmail.com' } });
    fireEvent.click(screen.getByLabelText('Allow anyone with an address on gmail.com to sign in'));
    fireEvent.change(domains, { target: { value: 'acme.com, outlook.com' } });
    expect(screen.getByLabelText('Allow anyone with an address on outlook.com to sign in')).toHaveProperty('checked', false);
    expect(screen.getByRole('button', { name: /^Save$/ })).toHaveProperty('disabled', true);
  });

  it('lists validation issues', async () => {
    await renderLoaded();
    putResponse = { status: 400, body: { error: 'Invalid sign-in settings', issues: [{ path: 'allowedEmailDomains.0', message: 'A bare domain' }] } };
    fireEvent.click(screen.getByRole('button', { name: /^Save$/ }));
    expect((await screen.findByRole('alert')).textContent).toContain('allowedEmailDomains.0: A bare domain');
  });

  it('offers a reload when someone else saved first', async () => {
    await renderLoaded();
    putResponse = { status: 409, body: { error: 'The org config was saved by someone else since you opened this page. Reload to see their changes.' } };
    fireEvent.click(screen.getByRole('button', { name: /^Save$/ }));
    const reload = await screen.findByRole('button', { name: 'Reload' });
    loaded = { ...loaded, version: 9, signIn: { ...loaded.signIn!, displayName: 'Theirs' } };
    fireEvent.click(reload);
    await waitFor(() => expect(screen.getByLabelText('Company name')).toHaveProperty('value', 'Theirs'));
    expect(screen.queryByRole('alert')).toBeNull();
  });

  it("with nothing stored, saves the install's first version and points to the next setup steps", async () => {
    loaded = { ...loaded, version: null, signIn: { allowedEmailDomains: ['acme.com'], providers: [] } };
    putResponse = { status: 200, body: { version: 1 } };
    const name = await renderLoaded();
    expect(screen.getByText(/Saving here stores this install's first one/)).toBeTruthy();
    fireEvent.change(name, { target: { value: 'Acme' } });
    loaded = { ...loaded, version: 1, signIn: { displayName: 'Acme', allowedEmailDomains: ['acme.com'], providers: [] } };
    fireEvent.click(screen.getByRole('button', { name: /^Save$/ }));
    const next = await screen.findByRole('status');
    expect(puts).toEqual([{ expectedVersion: null, signIn: { displayName: 'Acme', allowedEmailDomains: ['acme.com'], providers: [] } }]);
    expect(within(next).getByRole('link', { name: 'connect a database' }).getAttribute('href')).toBe('/settings/admin/databases');
    expect(within(next).getByRole('link', { name: 'choose the LLM' }).getAttribute('href')).toBe('/settings/admin/llm');
    expect(within(next).getByRole('link', { name: 'draft the rest of the config from it' }).getAttribute('href')).toBe('/settings/onboarding');
  });

  it('has no form with invalid stored sections', async () => {
    loaded = { ...loaded, version: 3, signIn: null, error: 'Invalid org config:\norg.yaml:2 org.allowedEmailDomains.0: A bare domain' };
    render(<CompanySignInSettings />);
    expect((await screen.findByRole('alert')).textContent).toMatch(/don't validate/);
    expect(screen.getByText(/A bare domain/)).toBeTruthy();
    expect(screen.queryByRole('button', { name: /^Save$/ })).toBeNull();
  });
});
