// @vitest-environment jsdom
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { cleanup, fireEvent, render, screen, waitFor, within } from '@testing-library/react';

/** Config history over a fake /api/admin/org-config/versions. */

const toast = vi.hoisted(() => ({ success: vi.fn(), error: vi.fn() }));
vi.mock('sonner', () => ({ toast }));

const { OrgConfigHistory } = await import('./OrgConfigHistory');

const summary = (version: number, extra: Record<string, unknown> = {}) => ({
  version,
  createdAt: '2026-11-01T00:00:00Z',
  createdBy: version === 1 ? 'bootstrap:pack' : 'ann@acme.com',
  note: version === 1 ? 'seeded from pack' : null,
  schemaVersion: 1,
  ...extra,
});

const knowledgeDiff = {
  file: 'knowledge.md',
  added: 1,
  removed: 1,
  hunks: [{ oldStart: 1, oldLines: 1, newStart: 1, newLines: 1, lines: [{ kind: 'remove', text: 'old fact' }, { kind: 'add', text: 'new fact' }] }],
};

let list: { versions: ReturnType<typeof summary>[]; schemaVersion: number; packOwned: boolean };
let details: Record<string, unknown>;
let restoreResponse: { status: number; body: unknown };
let requests: string[];
let posts: { url: string; body: unknown }[];

function json(body: unknown, status = 200) {
  return new Response(JSON.stringify(body), { status, headers: { 'Content-Type': 'application/json' } });
}

function detail(version: number, overrides: Record<string, unknown> = {}) {
  return {
    version: summary(version),
    against: version > 1 ? summary(version - 1) : null,
    latestVersion: 3,
    files: [knowledgeDiff],
    restore: version === 3 ? { ok: false, reason: 'current', message: 'Version 3 is already the current version.', issues: [] } : { ok: true, changesSignIn: false, consumerDomains: [] },
    ...overrides,
  };
}

async function fakeApi(input: RequestInfo | URL, init?: RequestInit): Promise<Response> {
  const url = String(input);
  requests.push(url);
  if (url === '/api/admin/org-config/versions') return json(list);
  if (init?.method === 'POST') {
    posts.push({ url, body: JSON.parse(String(init.body)) });
    return json(restoreResponse.body, restoreResponse.status);
  }
  if (url in details) return json(details[url]);
  throw new Error(`unexpected ${url}`);
}

beforeEach(() => {
  list = { versions: [summary(3), summary(2), summary(1)], schemaVersion: 1, packOwned: false };
  details = {
    '/api/admin/org-config/versions/3?against=previous': detail(3),
    '/api/admin/org-config/versions/2?against=previous': detail(2),
    '/api/admin/org-config/versions/2?against=current': detail(2, { against: summary(3) }),
    '/api/admin/org-config/versions/1?against=previous': detail(1),
  };
  restoreResponse = { status: 200, body: { version: 4 } };
  requests = [];
  posts = [];
  vi.stubGlobal('fetch', vi.fn(fakeApi));
});

afterEach(() => {
  cleanup();
  vi.unstubAllGlobals();
  toast.success.mockClear();
  toast.error.mockClear();
});

async function renderLoaded() {
  render(<OrgConfigHistory />);
  await screen.findByText('What v3 changed from v2.');
}

// A version whose restore changes sign-in to newly allow gmail.com.
const gmailDetail = (version: number) => detail(version, { restore: { ok: true, changesSignIn: true, consumerDomains: ['gmail.com'] } });
const gmailCheckbox = () => screen.getByRole('checkbox', { name: 'Allow anyone with an address on gmail.com to sign in' }) as HTMLInputElement;

const versionButton = (v: number) => within(screen.getByRole('list', { name: 'Versions' })).getByRole('button', { name: new RegExp(`^v${v}\\b`) });

describe('OrgConfigHistory', () => {
  it('lists versions with who, when and note, and shows the newest diffed against its predecessor', async () => {
    await renderLoaded();
    expect(versionButton(3).textContent).toContain('current');
    expect(versionButton(1).textContent).toContain('bootstrap:pack');
    expect(versionButton(1).textContent).toContain('seeded from pack');
    expect(versionButton(3).getAttribute('aria-pressed')).toBe('true');

    const file = screen.getByRole('group', { name: 'Changes to knowledge.md' });
    expect(file.textContent).toContain('@@ -1,1 +1,1 @@');
    expect(file.textContent).toContain('-old fact');
    expect(file.textContent).toContain('+new fact');
    // The current version can't be restored, so no button.
    expect(screen.queryByRole('button', { name: 'Restore this version' })).toBeNull();
  });

  it('flags versions saved under another schema', async () => {
    list.versions[2] = summary(1, { schemaVersion: 2 });
    await renderLoaded();
    expect(versionButton(1).textContent).toContain('schema 2');
    expect(versionButton(2).textContent).not.toContain('schema');
  });

  it('compares a version with the current one', async () => {
    await renderLoaded();
    fireEvent.click(versionButton(2));
    await screen.findByText('What v2 changed from v1.');
    fireEvent.change(screen.getByRole('combobox'), { target: { value: 'current' } });
    await screen.findByText('What restoring v2 would change in the current version (v3).');
    expect(requests).toContain('/api/admin/org-config/versions/2?against=current');
  });

  it('restores after a confirmation, against the latest version, and reloads', async () => {
    await renderLoaded();
    fireEvent.click(versionButton(2));
    fireEvent.click(await screen.findByRole('button', { name: 'Restore this version' }));
    expect(screen.getByText(/Save v2's files as a new version, v4\?/)).toBeTruthy();
    expect(posts).toEqual([]);

    fireEvent.click(screen.getByRole('button', { name: 'Restore v2' }));
    await waitFor(() => expect(toast.success).toHaveBeenCalledWith('Restored v2 as v4'));
    expect(posts).toEqual([{ url: '/api/admin/org-config/versions/2/restore', body: { expectedVersion: 3 } }]);
    expect(requests.filter((r) => r === '/api/admin/org-config/versions')).toHaveLength(2);
  });

  it('cancels without restoring', async () => {
    await renderLoaded();
    fireEvent.click(versionButton(2));
    fireEvent.click(await screen.findByRole('button', { name: 'Restore this version' }));
    fireEvent.click(screen.getByRole('button', { name: 'Cancel' }));
    expect(screen.getByRole('button', { name: 'Restore this version' })).toBeTruthy();
    expect(posts).toEqual([]);
  });

  it('warns when restoring changes sign-in, and that a pack-owned config becomes admin-owned', async () => {
    list.packOwned = true;
    details['/api/admin/org-config/versions/2?against=previous'] = detail(2, { restore: { ok: true, changesSignIn: true, consumerDomains: [] } });
    await renderLoaded();
    expect(screen.queryByText(/changes sign-in/)).toBeNull();
    fireEvent.click(versionButton(2));
    expect(await screen.findByText(/Restoring v2 changes sign-in/)).toBeTruthy();
    fireEvent.click(screen.getByRole('button', { name: 'Restore this version' }));
    expect(screen.getByText(/pack will no longer re-sync/)).toBeTruthy();
  });

  it('keeps Restore disabled until the admin confirms a consumer email domain the version allows', async () => {
    details['/api/admin/org-config/versions/2?against=previous'] = gmailDetail(2);
    await renderLoaded();
    fireEvent.click(versionButton(2));
    fireEvent.click(await screen.findByRole('button', { name: 'Restore this version' }));
    expect(screen.getByText(/gmail\.com is a consumer email domain/)).toBeTruthy();
    expect((screen.getByRole('button', { name: 'Restore v2' }) as HTMLButtonElement).disabled).toBe(true);
  });

  it('sends allowConsumerDomain once the admin confirms the consumer email domain', async () => {
    details['/api/admin/org-config/versions/2?against=previous'] = gmailDetail(2);
    await renderLoaded();
    fireEvent.click(versionButton(2));
    fireEvent.click(await screen.findByRole('button', { name: 'Restore this version' }));
    fireEvent.click(gmailCheckbox());
    fireEvent.click(screen.getByRole('button', { name: 'Restore v2' }));
    await waitFor(() => expect(toast.success).toHaveBeenCalledWith('Restored v2 as v4'));
    expect(posts).toEqual([{ url: '/api/admin/org-config/versions/2/restore', body: { expectedVersion: 3, allowConsumerDomain: true } }]);
  });

  it('asks again for the consumer domain after a cancelled restore', async () => {
    details['/api/admin/org-config/versions/2?against=previous'] = gmailDetail(2);
    await renderLoaded();
    fireEvent.click(versionButton(2));
    fireEvent.click(await screen.findByRole('button', { name: 'Restore this version' }));
    fireEvent.click(gmailCheckbox());
    fireEvent.click(screen.getByRole('button', { name: 'Cancel' }));
    fireEvent.click(screen.getByRole('button', { name: 'Restore this version' }));
    expect(gmailCheckbox().checked).toBe(false);
  });

  it('asks again for the consumer domain after selecting another version', async () => {
    details['/api/admin/org-config/versions/2?against=previous'] = gmailDetail(2);
    details['/api/admin/org-config/versions/1?against=previous'] = gmailDetail(1);
    await renderLoaded();
    fireEvent.click(versionButton(2));
    fireEvent.click(await screen.findByRole('button', { name: 'Restore this version' }));
    fireEvent.click(gmailCheckbox());
    fireEvent.click(versionButton(1));
    fireEvent.click(await screen.findByRole('button', { name: 'Restore this version' }));
    expect(gmailCheckbox().checked).toBe(false);
  });

  it("explains why a version can't be restored, with its issues, and offers no button", async () => {
    details['/api/admin/org-config/versions/1?against=previous'] = detail(1, {
      restore: {
        ok: false,
        reason: 'invalid',
        message: "Version 1 doesn't pass this build's validation, so it can't be restored as it is.",
        issues: [{ file: 'org.yaml', path: 'retiredSection', line: 4, message: 'Unrecognized key' }],
      },
    });
    await renderLoaded();
    fireEvent.click(versionButton(1));
    expect(await screen.findByText(/doesn't pass this build's validation/)).toBeTruthy();
    expect(screen.getByText('org.yaml:4 retiredSection: Unrecognized key')).toBeTruthy();
    expect(screen.getByText('v1 is the first version: everything in it is new.')).toBeTruthy();
    expect(screen.queryByRole('button', { name: 'Restore this version' })).toBeNull();
  });

  it('shows a refused restore (lockout) and offers a reload when someone saved meanwhile', async () => {
    await renderLoaded();
    fireEvent.click(versionButton(2));
    fireEvent.click(await screen.findByRole('button', { name: 'Restore this version' }));

    restoreResponse = { status: 400, body: { error: 'Your email (ann@acme.com) is not on the allowed domains (acme.io), so you could not sign in after saving.', reason: 'lockout' } };
    fireEvent.click(screen.getByRole('button', { name: 'Restore v2' }));
    expect((await screen.findByRole('alert')).textContent).toContain('ann@acme.com');
    expect(screen.queryByRole('button', { name: 'Reload' })).toBeNull();

    restoreResponse = { status: 409, body: { error: 'The org config was saved by someone else since you opened this page.' } };
    fireEvent.click(screen.getByRole('button', { name: 'Restore v2' }));
    fireEvent.click(await screen.findByRole('button', { name: 'Reload' }));
    await waitFor(() => expect(requests.filter((r) => r === '/api/admin/org-config/versions')).toHaveLength(2));
    expect(toast.success).not.toHaveBeenCalled();
  });

  it('offers to confirm a confirmable refusal, starts each new one unticked, and sends every confirmation so far', async () => {
    await renderLoaded();
    fireEvent.click(versionButton(2));
    fireEvent.click(await screen.findByRole('button', { name: 'Restore this version' }));
    const restoreButton = () => screen.getByRole('button', { name: 'Restore v2' }) as HTMLButtonElement;
    const lockoutBox = () => screen.getByRole('checkbox', { name: 'I understand: save it anyway' }) as HTMLInputElement;
    const offHostBox = () => screen.getByRole('checkbox', { name: 'Send the API key to this base URL' }) as HTMLInputElement;

    restoreResponse = { status: 400, body: { error: 'Your email (ann@acme.com) is not on org.allowedEmailDomains (acme.io), so you could not sign in after saving. Add your domain, or confirm to save it anyway.', confirm: 'allowSelfLockout' } };
    fireEvent.click(restoreButton());
    expect((await screen.findByRole('alert')).textContent).toContain('confirm to save it anyway');
    expect(lockoutBox().checked).toBe(false);
    expect(restoreButton().disabled).toBe(true);
    fireEvent.click(lockoutBox());
    expect(restoreButton().disabled).toBe(false);

    restoreResponse = {
      status: 400,
      body: { error: 'Invalid org config', issues: [{ file: 'org.yaml', path: 'llm.baseUrl', message: 'gateway.acme.com is not api.anthropic.com, then confirm to save them' }], confirm: 'allowOffHostKey' },
    };
    fireEvent.click(restoreButton());
    await screen.findByText('org.yaml llm.baseUrl: gateway.acme.com is not api.anthropic.com, then confirm to save them');
    expect(posts.at(-1)?.body).toEqual({ expectedVersion: 3, allowSelfLockout: true });
    expect(screen.queryByRole('checkbox', { name: 'I understand: save it anyway' })).toBeNull();
    expect(offHostBox().checked).toBe(false);
    expect(restoreButton().disabled).toBe(true);
    fireEvent.click(offHostBox());

    restoreResponse = { status: 200, body: { version: 4 } };
    fireEvent.click(restoreButton());
    await waitFor(() => expect(toast.success).toHaveBeenCalledWith('Restored v2 as v4'));
    expect(posts.at(-1)?.body).toEqual({ expectedVersion: 3, allowSelfLockout: true, allowOffHostKey: true });
  });

  it('forgets confirmations after a cancelled restore', async () => {
    await renderLoaded();
    fireEvent.click(versionButton(2));
    fireEvent.click(await screen.findByRole('button', { name: 'Restore this version' }));
    restoreResponse = { status: 400, body: { error: 'Locked out. Fix it, or confirm to save it anyway.', confirm: 'allowSelfLockout' } };
    fireEvent.click(screen.getByRole('button', { name: 'Restore v2' }));
    fireEvent.click(await screen.findByRole('checkbox', { name: 'I understand: save it anyway' }));
    fireEvent.click(screen.getByRole('button', { name: 'Restore v2' }));
    await waitFor(() => expect(posts).toHaveLength(2));
    // Cancel is disabled until the refusal is read; a click before then does nothing.
    await waitFor(() => expect((screen.getByRole('button', { name: 'Cancel' }) as HTMLButtonElement).disabled).toBe(false));
    fireEvent.click(screen.getByRole('button', { name: 'Cancel' }));

    restoreResponse = { status: 200, body: { version: 4 } };
    fireEvent.click(screen.getByRole('button', { name: 'Restore this version' }));
    expect(screen.queryByRole('checkbox', { name: 'I understand: save it anyway' })).toBeNull();
    fireEvent.click(screen.getByRole('button', { name: 'Restore v2' }));
    await waitFor(() => expect(toast.success).toHaveBeenCalled());
    expect(posts.at(-1)?.body).toEqual({ expectedVersion: 3 });
  });

  it("drops a restore refusal that lands after another version was selected, so its confirmation can't apply there", async () => {
    let resolveRestore!: (res: Response) => void;
    vi.stubGlobal(
      'fetch',
      vi.fn((input: RequestInfo | URL, init?: RequestInit) => {
        if (init?.method !== 'POST') return fakeApi(input, init);
        posts.push({ url: String(input), body: JSON.parse(String(init.body)) });
        return new Promise<Response>((resolve) => (resolveRestore = resolve));
      }),
    );
    await renderLoaded();
    fireEvent.click(versionButton(2));
    fireEvent.click(await screen.findByRole('button', { name: 'Restore this version' }));
    fireEvent.click(screen.getByRole('button', { name: 'Restore v2' }));
    await waitFor(() => expect(posts).toHaveLength(1));

    fireEvent.click(versionButton(1));
    fireEvent.click(await screen.findByRole('button', { name: 'Restore this version' }));
    resolveRestore(json({ error: 'gateway.acme.com is not api.anthropic.com, then confirm to save them', confirm: 'allowOffHostKey' }, 400));
    await waitFor(() => expect((screen.getByRole('button', { name: 'Restore v1' }) as HTMLButtonElement).disabled).toBe(false));
    expect(screen.queryByRole('alert')).toBeNull();
    expect(screen.queryByRole('checkbox', { name: 'Send the API key to this base URL' })).toBeNull();
    expect(toast.success).not.toHaveBeenCalled();
  });

  it('says so when nothing is saved yet', async () => {
    list = { versions: [], schemaVersion: 1, packOwned: false };
    render(<OrgConfigHistory />);
    expect(await screen.findByText(/No org config is saved yet/)).toBeTruthy();
  });
});
