// @vitest-environment jsdom
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { cleanup, fireEvent, render, screen, waitFor, within } from '@testing-library/react';
import { connectorFormSpec, INTEGRATION_NAMES, storedIntegrations } from '@/lib/org-config/connector-form';
import { CONNECTOR_SETUP_STEPS } from '@/lib/org-config/connector-setup-steps';
import { mcpServerSlug, mcpServerToolPrefix } from '@/lib/org-config/mcp-servers';

/**
 * Connectors card over a fake /api/admin/connectors (its listing built with
 * the real form generation) and /api/admin/org-secrets.
 */

const toast = vi.hoisted(() => ({ success: vi.fn(), error: vi.fn(), warning: vi.fn() }));
// A neutral pack's integrations, after the built-in ones.
vi.mock('#org-pack/connector-config', () => import('@/lib/org-config/__fixtures__/example-pack-config'));
vi.mock('sonner', () => ({ toast }));
vi.mock('next/link', () => ({ default: ({ href, children, ...rest }: { href: string; children: React.ReactNode }) => <a href={href} {...rest}>{children}</a> }));

const { ConnectorSettings } = await import('./ConnectorSettings');
const { CONNECTOR_DESCRIPTIONS } = await import('./connector-descriptions');

const ACME_ORG_YAML = 'integrations:\n  linear:\n    apiKeyRef: secret:LINEAR # rotated yearly\n    allowedTeamKeys: [ENG]\n  sentry:\n    enabled: false\n';

let orgYaml: string | null;
let version: number;
let packOwned: boolean;
let saveResponse: { status: number; body: unknown } | null;
let testResponse: { status: number; body: unknown };
let requests: { method: string; url: string; body?: Record<string, unknown> }[];

function json(body: unknown, status = 200) {
  return new Response(JSON.stringify(body), { status, headers: { 'Content-Type': 'application/json' } });
}

function listing() {
  const stored = orgYaml === null ? {} : storedIntegrations(orgYaml);
  return {
    version: orgYaml === null ? null : version,
    packOwned,
    error: null,
    connectors: INTEGRATION_NAMES.map((name) => ({
      name,
      configured: name in stored,
      settings: stored[name]?.settings ?? null,
      yaml: stored[name]?.yaml ?? '',
      issues: [],
      form: connectorFormSpec(name),
      setupSteps: CONNECTOR_SETUP_STEPS[name],
    })),
  };
}

async function fakeApi(input: RequestInfo | URL, init?: RequestInit): Promise<Response> {
  const url = String(input);
  const method = init?.method ?? 'GET';
  const body = init?.body ? JSON.parse(String(init.body)) : undefined;
  requests.push({ method, url, body });
  if (url === '/api/admin/connectors' && method === 'GET') return json(listing());
  if (url === '/api/admin/org-secrets' && method === 'GET') {
    return json({ available: true, secrets: [{ name: 'LINEAR', updatedAt: '2026-10-01T00:00:00Z' }, { name: 'SENTRY', updatedAt: '2026-10-01T00:00:00Z' }], referencedNames: [] });
  }
  if (url.endsWith('/test') && method === 'POST') return json(testResponse.body, testResponse.status);
  if (url.startsWith('/api/admin/org-secrets/') && method === 'PUT') {
    return json({ name: decodeURIComponent(url.slice('/api/admin/org-secrets/'.length)), updatedAt: '2026-11-01T00:00:00Z' });
  }
  if (url.startsWith('/api/admin/connectors/') && method === 'PUT') {
    if (saveResponse) return json(saveResponse.body, saveResponse.status);
    version += 1;
    return json({ version });
  }
  throw new Error(`unexpected ${method} ${url}`);
}

const saves = () => requests.filter((r) => r.method === 'PUT' && r.url.startsWith('/api/admin/connectors/'));
const card = (name: string) => screen.getByRole('group', { name });

beforeEach(() => {
  orgYaml = ACME_ORG_YAML;
  version = 7;
  packOwned = false;
  saveResponse = null;
  testResponse = { status: 200, body: { ok: true, issues: [], connectors: [{ type: 'linear', status: 'ok' }], secrets: [{ field: 'apiKeyRef', ref: 'secret:LINEAR', problem: null }] } };
  requests = [];
  vi.stubGlobal('fetch', vi.fn(fakeApi));
});

afterEach(() => {
  cleanup();
  vi.unstubAllGlobals();
  toast.success.mockReset();
  toast.warning.mockReset();
});

describe('ConnectorSettings', () => {
  it('with nothing stored, says to import a config first and offers no editing', async () => {
    orgYaml = null;
    render(<ConnectorSettings />);
    expect(await screen.findByText(/No org config is saved yet/)).toBeTruthy();
    expect(screen.queryByRole('button', { name: /Add connector/ })).toBeNull();
  });

  it('lists the configured connectors with their state, and offers the rest to add', async () => {
    render(<ConnectorSettings />);
    expect(within(await screen.findByRole('group', { name: 'linear' })).getByText('Enabled')).toBeTruthy();
    expect(within(card('sentry')).getByText('Disabled')).toBeTruthy();
    const add = screen.getByRole('combobox', { name: 'Connector to add' });
    const options = within(add).getAllByRole('option').map((o) => o.textContent);
    expect(options).toEqual(['Choose a connector…', 'dbt', 'github', 'front', 'mintlify', 'incidentIo', 'stripe', 'bolt', 'mcp', 'slack', 'exampleDb', 'exampleApi']);
    expect(screen.queryByText(/pack will no longer re-sync/)).toBeNull();
  });

  it('describes every connector this build knows, and nothing else', () => {
    expect(Object.keys(CONNECTOR_DESCRIPTIONS).sort()).toEqual([...INTEGRATION_NAMES].sort());
    for (const [name, about] of Object.entries(CONNECTOR_DESCRIPTIONS)) {
      expect(about.title, name).not.toBe('');
      expect(about.summary, name).not.toBe('');
      expect(about.howItWorks.length, name).toBeGreaterThan(0);
    }
  });

  it("names an MCP server's tools by its slug, as the connector does", () => {
    expect(CONNECTOR_DESCRIPTIONS.mcp.howItWorks.join('\n')).toContain(`"My CRM" gives ${mcpServerToolPrefix(mcpServerSlug('My CRM'))}<tool>`);
  });

  it("says what a configured connector is and, folded, how it works", async () => {
    render(<ConnectorSettings />);
    const linear = await screen.findByRole('group', { name: 'linear' });
    expect(linear.textContent).toContain(CONNECTOR_DESCRIPTIONS.linear.summary);
    const steps = within(linear).getByRole('list', { name: 'How Linear works' });
    expect(steps.closest('details')?.open).toBe(false);
    expect(within(steps).getAllByRole('listitem').map((li) => li.textContent)).toEqual(CONNECTOR_DESCRIPTIONS.linear.howItWorks);
  });

  it('says what a connector is when it is picked to add, and on its new card', async () => {
    render(<ConnectorSettings />);
    const add = await screen.findByRole('combobox', { name: 'Connector to add' });
    expect(screen.queryByText(CONNECTOR_DESCRIPTIONS.front.summary)).toBeNull();
    fireEvent.change(add, { target: { value: 'front' } });
    expect(screen.getByText(CONNECTOR_DESCRIPTIONS.front.summary)).toBeTruthy();
    fireEvent.click(screen.getByRole('button', { name: /Add connector/ }));
    expect(card('front').textContent).toContain(CONNECTOR_DESCRIPTIONS.front.summary);
    expect(within(card('front')).getByRole('list', { name: 'How Front works' })).toBeTruthy();
  });

  it('warns that saving takes the config over from the pack', async () => {
    packOwned = true;
    render(<ConnectorSettings />);
    expect(await screen.findByText(/pack will no longer re-sync/)).toBeTruthy();
  });

  it('disables and enables a connector against the loaded version, keeping its other settings', async () => {
    render(<ConnectorSettings />);
    const linear = await screen.findByRole('group', { name: 'linear' });
    // What the toggle stores, so the reload after it shows linear disabled.
    orgYaml = ACME_ORG_YAML.replace('allowedTeamKeys: [ENG]\n', 'allowedTeamKeys: [ENG]\n    enabled: false\n');
    fireEvent.click(within(linear).getByRole('button', { name: 'Disable' }));
    await waitFor(() => expect(saves()).toHaveLength(1));
    expect(saves()[0]).toMatchObject({
      url: '/api/admin/connectors/linear',
      body: { expectedVersion: 7, settings: { apiKeyRef: 'secret:LINEAR', allowedTeamKeys: ['ENG'], enabled: false } },
    });
    await waitFor(() => expect(toast.success).toHaveBeenCalledWith('linear disabled'));
    // The toast comes before that reload, and the next toggle saves on the version it reads.
    await within(card('linear')).findByRole('button', { name: 'Enable' });

    fireEvent.click(within(card('sentry')).getByRole('button', { name: 'Enable' }));
    await waitFor(() => expect(saves()).toHaveLength(2));
    expect(saves()[1].body).toEqual({ expectedVersion: 8, settings: { enabled: true } });
  });

  it('shows why a toggle was refused, and offers a reload when someone saved since', async () => {
    saveResponse = { status: 409, body: { error: 'The org config was saved by someone else since you opened this page. Reload to see their changes.' } };
    render(<ConnectorSettings />);
    fireEvent.click(within(await screen.findByRole('group', { name: 'linear' })).getByRole('button', { name: 'Disable' }));
    const alert = await within(card('linear')).findByRole('alert');
    expect(alert.textContent).toContain('saved by someone else');
    fireEvent.click(within(alert).getByRole('button', { name: 'Reload' }));
    await waitFor(() => expect(requests.filter((r) => r.url === '/api/admin/connectors')).toHaveLength(2));
  });

  it('reloads a stale editor with the settings someone else saved, and saves over those', async () => {
    saveResponse = { status: 409, body: { error: 'The org config was saved by someone else since you opened this page. Reload to see their changes.' } };
    render(<ConnectorSettings />);
    fireEvent.click(within(await screen.findByRole('group', { name: 'linear' })).getByRole('button', { name: 'Edit' }));
    fireEvent.change(within(card('linear')).getByLabelText('allowedTeamKeys'), { target: { value: 'MINE' } });
    fireEvent.click(within(card('linear')).getByRole('button', { name: 'Save' }));
    const alert = await within(card('linear')).findByRole('alert');

    // Meanwhile another admin changed linear.
    orgYaml = ACME_ORG_YAML.replace('allowedTeamKeys: [ENG]', 'allowedTeamKeys: [OPS]');
    version = 8;
    saveResponse = null;
    fireEvent.click(within(alert).getByRole('button', { name: 'Reload' }));
    await waitFor(() => expect((within(card('linear')).getByLabelText('allowedTeamKeys') as HTMLInputElement).value).toBe('OPS'));
    expect(within(card('linear')).queryByRole('alert')).toBeNull();

    fireEvent.click(within(card('linear')).getByRole('button', { name: 'Save' }));
    await waitFor(() => expect(saves()).toHaveLength(2));
    expect(saves()[1].body).toEqual({ expectedVersion: 8, settings: { apiKeyRef: 'secret:LINEAR', allowedTeamKeys: ['OPS'] } });
  });

  it('edits through the generated form: secret picker, list and flag', async () => {
    render(<ConnectorSettings />);
    fireEvent.click(within(await screen.findByRole('group', { name: 'linear' })).getByRole('button', { name: 'Edit' }));
    const linear = card('linear');
    const picker = within(linear).getByLabelText('apiKeyRef') as HTMLSelectElement;
    expect(picker.value).toBe('secret:LINEAR');
    expect(within(picker).getAllByRole('option').map((o) => o.getAttribute('value'))).toEqual(['', 'secret:LINEAR', 'secret:SENTRY']);
    // Secrets are picked, never typed: there is no text input for them.
    expect(picker.tagName).toBe('SELECT');

    fireEvent.change(within(linear).getByLabelText('allowedTeamKeys'), { target: { value: 'ENG, DAT,' } });
    fireEvent.click(within(linear).getByLabelText('enableDataRequests'));
    fireEvent.change(within(linear).getByLabelText('requestTeamKey'), { target: { value: 'DAT' } });
    fireEvent.click(within(linear).getByRole('button', { name: 'Save' }));
    await waitFor(() => expect(saves()).toHaveLength(1));
    expect(saves()[0].body).toEqual({
      expectedVersion: 7,
      settings: { apiKeyRef: 'secret:LINEAR', allowedTeamKeys: ['ENG', 'DAT'], enableDataRequests: true, requestTeamKey: 'DAT' },
    });
    await waitFor(() => expect(toast.success).toHaveBeenCalledWith('linear settings saved'));
  });

  it('shows the validation issues of a refused save', async () => {
    saveResponse = { status: 400, body: { error: 'Invalid linear settings', issues: [{ path: 'requestLabel', message: 'Required when enableDataRequests is true' }] } };
    render(<ConnectorSettings />);
    fireEvent.click(within(await screen.findByRole('group', { name: 'linear' })).getByRole('button', { name: 'Edit' }));
    fireEvent.click(within(card('linear')).getByRole('button', { name: 'Save' }));
    const alert = await within(card('linear')).findByRole('alert');
    expect(alert.textContent).toContain('requestLabel: Required when enableDataRequests is true');
    expect(within(alert).queryByRole('button', { name: 'Reload' })).toBeNull();
  });

  it('shows the setup steps, open while adding a connector and folded while editing one', async () => {
    render(<ConnectorSettings />);
    fireEvent.change(await screen.findByRole('combobox', { name: 'Connector to add' }), { target: { value: 'front' } });
    fireEvent.click(screen.getByRole('button', { name: /Add connector/ }));
    const steps = within(card('front')).getByText('Setup steps').closest('details')!;
    expect(steps.open).toBe(true);
    expect(within(steps).getAllByRole('listitem')).toHaveLength(CONNECTOR_SETUP_STEPS.front.length);
    expect(within(steps).getByText('inboxIds').tagName).toBe('CODE');

    fireEvent.click(within(card('front')).getByRole('button', { name: 'Cancel' }));
    expect(within(card('linear')).queryByText('Setup steps')).toBeNull();
    fireEvent.click(within(card('linear')).getByRole('button', { name: 'Edit' }));
    expect(within(card('linear')).getByText('Setup steps').closest('details')!.open).toBe(false);
  });

  it('adds a connector', async () => {
    render(<ConnectorSettings />);
    fireEvent.change(await screen.findByRole('combobox', { name: 'Connector to add' }), { target: { value: 'front' } });
    fireEvent.click(screen.getByRole('button', { name: /Add connector/ }));
    const front = card('front');
    expect(within(front).getByText(/the form keeps whatever they are set to/).textContent).toContain('minRequestSpacingMs');
    fireEvent.change(within(front).getByLabelText('inboxIds'), { target: { value: 'inb_1' } });
    fireEvent.click(within(front).getByRole('button', { name: 'Save' }));
    await waitFor(() => expect(saves()).toHaveLength(1));
    expect(saves()[0]).toMatchObject({ url: '/api/admin/connectors/front', body: { expectedVersion: 7, settings: { inboxIds: ['inb_1'] } } });
  });

  it('adds MCP servers by name, tests one, and saves the list', async () => {
    testResponse = { status: 200, body: { ok: true, issues: [], error: null, listed: 2, tools: [{ name: 'mcp_acmedocs_delete', readOnly: false }, { name: 'mcp_acmedocs_search', readOnly: true }] } };
    render(<ConnectorSettings />);
    fireEvent.change(await screen.findByRole('combobox', { name: 'Connector to add' }), { target: { value: 'mcp' } });
    fireEvent.click(screen.getByRole('button', { name: /Add connector/ }));
    const mcp = card('mcp');
    // The list has its own editor, not a pointer to the YAML tab.
    expect(within(mcp).queryByText(/in the YAML tab/)).toBeNull();

    fireEvent.click(within(mcp).getByRole('button', { name: 'Add server' }));
    const server = within(mcp).getByRole('group', { name: 'New MCP server' });
    fireEvent.change(within(server).getByLabelText('Name'), { target: { value: 'Acme Docs' } });
    expect(within(server).getByText('mcp_acmedocs_*')).toBeTruthy();
    fireEvent.change(within(server).getByLabelText('URL'), { target: { value: 'https://docs.acme.com/mcp' } });
    fireEvent.change(within(server).getByLabelText('Credential'), { target: { value: 'secret:LINEAR' } });

    fireEvent.click(within(server).getByRole('button', { name: 'Test server' }));
    const status = await within(server).findByRole('status');
    expect(status.textContent).toContain('Connected: 2 tools listed, 1 read-only.');
    expect(status.textContent).toContain('mcp_acmedocs_delete (writes: needs Allow write tools)');
    expect(requests.find((r) => r.url === '/api/admin/connectors/mcp/servers/test')?.body).toEqual({
      server: { name: 'Acme Docs', url: 'https://docs.acme.com/mcp', tokenRef: 'secret:LINEAR' },
    });

    fireEvent.click(within(mcp).getByRole('button', { name: 'Add server' }));
    fireEvent.change(within(within(mcp).getByRole('group', { name: 'New MCP server' })).getByLabelText('Name'), { target: { value: 'Tickets' } });
    fireEvent.click(within(within(mcp).getByRole('group', { name: 'Tickets' })).getByRole('button', { name: 'Remove' }));
    fireEvent.click(within(mcp).getByRole('button', { name: 'Save' }));
    await waitFor(() => expect(saves()).toHaveLength(1));
    expect(saves()[0]).toMatchObject({
      url: '/api/admin/connectors/mcp',
      body: { expectedVersion: 7, settings: { servers: [{ name: 'Acme Docs', url: 'https://docs.acme.com/mcp', tokenRef: 'secret:LINEAR' }] } },
    });
  });

  it('edits the YAML, kept as written until the form changes it, and saves the text', async () => {
    render(<ConnectorSettings />);
    fireEvent.click(within(await screen.findByRole('group', { name: 'linear' })).getByRole('button', { name: 'Edit' }));
    const linear = card('linear');
    fireEvent.click(within(linear).getByRole('tab', { name: 'YAML' }));
    const text = within(linear).getByLabelText('integrations.linear') as HTMLTextAreaElement;
    expect(text.value).toBe('apiKeyRef: secret:LINEAR # rotated yearly\nallowedTeamKeys: [ENG]\n');
    fireEvent.change(text, { target: { value: 'apiKeyRef: secret:SENTRY # moved\n' } });

    // Back to the form and to the YAML: the form shows the YAML's settings.
    fireEvent.click(within(linear).getByRole('tab', { name: 'Form' }));
    expect((within(linear).getByLabelText('apiKeyRef') as HTMLSelectElement).value).toBe('secret:SENTRY');
    fireEvent.click(within(linear).getByRole('tab', { name: 'YAML' }));
    fireEvent.click(within(linear).getByRole('button', { name: 'Save' }));
    await waitFor(() => expect(saves()).toHaveLength(1));
    expect(saves()[0].body).toEqual({ expectedVersion: 7, yaml: 'apiKeyRef: secret:SENTRY # moved\n' });
  });

  it('keeps the YAML editor open on YAML the form cannot read', async () => {
    render(<ConnectorSettings />);
    fireEvent.click(within(await screen.findByRole('group', { name: 'linear' })).getByRole('button', { name: 'Edit' }));
    const linear = card('linear');
    fireEvent.click(within(linear).getByRole('tab', { name: 'YAML' }));
    fireEvent.change(within(linear).getByLabelText('integrations.linear'), { target: { value: '- a\n' } });
    fireEvent.click(within(linear).getByRole('tab', { name: 'Form' }));
    expect(within(linear).getByRole('alert').textContent).toContain('Fix the YAML first');
    expect(within(linear).getByLabelText('integrations.linear')).toBeTruthy();
  });

  it('tests the unsaved settings and shows the result', async () => {
    render(<ConnectorSettings />);
    fireEvent.click(within(await screen.findByRole('group', { name: 'linear' })).getByRole('button', { name: 'Edit' }));
    const linear = card('linear');
    fireEvent.change(within(linear).getByLabelText('allowedTeamKeys'), { target: { value: 'OPS' } });
    fireEvent.click(within(linear).getByRole('button', { name: 'Test' }));
    const status = await within(linear).findByRole('status');
    expect(status.textContent).toContain('These settings check out.');
    expect(status.textContent).toContain('secret:LINEAR resolves');
    expect(requests.find((r) => r.url.endsWith('/test'))).toMatchObject({
      method: 'POST',
      url: '/api/admin/connectors/linear/test',
      body: { settings: { apiKeyRef: 'secret:LINEAR', allowedTeamKeys: ['OPS'] } },
    });
    expect(saves()).toHaveLength(0);
  });

  it("says next to Test what each connector's Test does", async () => {
    const settingsOnly = "Test checks these settings, unsaved, and that their secrets resolve. It doesn't call the service.";
    const help: Record<string, string> = {
      dbt: settingsOnly,
      github: settingsOnly,
      linear: settingsOnly,
      sentry: settingsOnly,
      front: settingsOnly,
      mintlify: settingsOnly,
      incidentIo: settingsOnly,
      stripe: settingsOnly,
      // Its per-server Test server connects and lists the tools.
      mcp: "Test checks these settings, unsaved, and that their secrets resolve. It doesn't connect to the servers; Test server does.",
      // No secret fields: its tokens come from connecting with OAuth.
      bolt: "Test checks these settings, unsaved. It doesn't call Bolt; connecting does.",
      slack: settingsOnly,
      exampleDb: settingsOnly,
      exampleApi: settingsOnly,
    };
    expect(Object.keys(help).sort()).toEqual([...INTEGRATION_NAMES].sort());
    for (const name of INTEGRATION_NAMES) {
      render(<ConnectorSettings />);
      if (name === 'linear' || name === 'sentry') {
        fireEvent.click(within(await screen.findByRole('group', { name })).getByRole('button', { name: 'Edit' }));
      } else {
        fireEvent.change(await screen.findByRole('combobox', { name: 'Connector to add' }), { target: { value: name } });
        fireEvent.click(screen.getByRole('button', { name: /Add connector/ }));
      }
      const test = within(card(name)).getByRole('button', { name: 'Test' });
      expect(test.parentElement?.textContent, name).toContain(help[name]);
      cleanup();
    }
  });

  it('shows a failed test and a refused one', async () => {
    testResponse = { status: 200, body: { ok: false, issues: [], connectors: [], secrets: [{ field: 'apiKeyRef', ref: 'secret:LINEAR', problem: 'no org secret named "LINEAR"' }] } };
    render(<ConnectorSettings />);
    fireEvent.click(within(await screen.findByRole('group', { name: 'linear' })).getByRole('button', { name: 'Edit' }));
    const linear = card('linear');
    fireEvent.click(within(linear).getByRole('button', { name: 'Test' }));
    const status = await within(linear).findByRole('status');
    expect(status.textContent).toContain('These settings have problems.');
    expect(status.textContent).toContain('no org secret named "LINEAR"');

    testResponse = { status: 429, body: { error: 'Too many tests. Wait a minute and try again.' } };
    fireEvent.click(within(linear).getByRole('button', { name: 'Test' }));
    expect((await within(linear).findByRole('alert')).textContent).toContain('Too many tests');
  });

  it('rotates the picked secret with the secrets input, and creates a new one', async () => {
    render(<ConnectorSettings />);
    fireEvent.click(within(await screen.findByRole('group', { name: 'linear' })).getByRole('button', { name: 'Edit' }));
    const linear = card('linear');
    fireEvent.click(within(linear).getByRole('button', { name: 'Rotate' }));
    expect(within(linear).getByLabelText('New value for LINEAR')).toBeTruthy();
    fireEvent.click(within(linear).getByRole('button', { name: 'New secret' }));
    expect(within(linear).getByLabelText('Secret name')).toBeTruthy();
    expect(within(linear).queryByLabelText('New value for LINEAR')).toBeNull();
    expect(within(linear).getByRole('link', { name: 'Manage secrets' }).getAttribute('href')).toBe('/settings/admin/secrets');
  });

  it('saves a new secret without saving the connector, then saves the connector with it and the pending edits', async () => {
    render(<ConnectorSettings />);
    fireEvent.click(within(await screen.findByRole('group', { name: 'linear' })).getByRole('button', { name: 'Edit' }));
    const linear = card('linear');
    fireEvent.change(within(linear).getByLabelText('allowedTeamKeys'), { target: { value: 'OPS' } });
    fireEvent.click(within(linear).getByRole('button', { name: 'New secret' }));
    fireEvent.change(within(linear).getByLabelText('Secret name'), { target: { value: 'LINEAR_2' } });
    fireEvent.change(within(linear).getByLabelText('Secret value'), { target: { value: 'lin_api_new' } });
    fireEvent.submit(within(linear).getByLabelText('Secret value'));

    await waitFor(() => expect((within(linear).getByLabelText('apiKeyRef') as HTMLSelectElement).value).toBe('secret:LINEAR_2'));
    expect(requests.filter((r) => r.method === 'PUT').map((r) => r.url)).toEqual(['/api/admin/org-secrets/LINEAR_2']);
    expect(saves()).toHaveLength(0);
    expect(toast.success).not.toHaveBeenCalledWith('linear settings saved');

    fireEvent.click(within(linear).getByRole('button', { name: 'Save' }));
    await waitFor(() => expect(saves()).toHaveLength(1));
    expect(saves()[0].body).toEqual({ expectedVersion: 7, settings: { apiKeyRef: 'secret:LINEAR_2', allowedTeamKeys: ['OPS'] } });
  });

  it("back from connecting Bolt, says how many tools web chat gets, and with none, that Bolt offers no read-only tools yet", async () => {
    window.history.replaceState(null, '', '/settings/admin/connectors?bolt=connected&tools=2');
    render(<ConnectorSettings />);
    await waitFor(() => expect(toast.success).toHaveBeenCalledWith('Bolt connected (2 tools)'));
    expect(window.location.search).toBe('');
    cleanup();

    window.history.replaceState(null, '', '/settings/admin/connectors?bolt=connected&tools=0');
    render(<ConnectorSettings />);
    await waitFor(() => expect(toast.warning).toHaveBeenCalledWith(expect.stringMatching(/^Bolt is connected, but it offers no read-only tools yet/)));
    expect(toast.success).toHaveBeenCalledOnce();
  });

  it('back from connecting Bolt with an outcome it does not know, even one named like an Object method, says it could not connect', async () => {
    for (const outcome of ['constructor', 'toString', '__proto__', 'bogus']) {
      toast.error.mockClear();
      window.history.replaceState(null, '', `/settings/admin/connectors?bolt=${outcome}`);
      render(<ConnectorSettings />);
      await waitFor(() => expect(toast.error).toHaveBeenCalledWith('Could not connect Bolt. Try again.'));
      cleanup();
    }
  });
});
