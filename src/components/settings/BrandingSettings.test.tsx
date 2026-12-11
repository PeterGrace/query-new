// @vitest-environment jsdom
import { readFileSync } from 'node:fs';
import { join } from 'node:path';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { cleanup, fireEvent, render, screen, waitFor, within } from '@testing-library/react';

/** Branding form over a fake /api/admin/branding and /api/admin/brand-assets. */

const toast = vi.hoisted(() => ({ success: vi.fn(), error: vi.fn() }));
vi.mock('sonner', () => ({ toast }));

const { BrandingSettings } = await import('./BrandingSettings');

type Asset = { contentType: string; sha256: string; byteSize: number; createdAt: string; createdBy: string | null };

interface Loaded {
  version: number | null;
  packOwned: boolean;
  branding: { productName: string; logoUrl?: string; faviconUrl?: string; theme: { light: Record<string, string>; dark: Record<string, string> } } | null;
  companyName: string | null;
  error: string | null;
  assets: { logo: Asset | null; favicon: Asset | null };
}

const LOGO: Asset = { contentType: 'image/png', sha256: 'abc', byteSize: 10, createdAt: '2026-11-01T00:00:00Z', createdBy: 'ann@acme.com' };

let loaded: Loaded;
let putResponse: { status: number; body: unknown };
let uploadResponse: { status: number; body: unknown };
let puts: Record<string, unknown>[];
let uploads: { url: string; file: File }[];

function json(body: unknown, status = 200) {
  return new Response(JSON.stringify(body), { status, headers: { 'Content-Type': 'application/json' } });
}

async function fakeApi(input: RequestInfo | URL, init?: RequestInit): Promise<Response> {
  const url = String(input);
  const method = init?.method ?? 'GET';
  if (url === '/api/admin/branding' && method === 'GET') return json(loaded);
  if (url === '/api/admin/branding' && method === 'PUT') {
    puts.push(JSON.parse(String(init?.body)));
    return json(putResponse.body, putResponse.status);
  }
  if (url.startsWith('/api/admin/brand-assets/') && method === 'POST') {
    uploads.push({ url, file: (init?.body as FormData).get('file') as File });
    return json(uploadResponse.body, uploadResponse.status);
  }
  throw new Error(`unexpected ${method} ${url}`);
}

beforeEach(() => {
  loaded = {
    version: 7,
    packOwned: false,
    branding: { productName: 'Acme Q', theme: { light: { primary: '#0B5FFF' }, dark: {} } },
    companyName: 'Acme',
    error: null,
    assets: { logo: null, favicon: null },
  };
  putResponse = { status: 200, body: { version: 8 } };
  uploadResponse = { status: 201, body: { asset: LOGO } };
  puts = [];
  uploads = [];
  vi.stubGlobal('fetch', vi.fn(fakeApi));
});

afterEach(() => {
  cleanup();
  vi.unstubAllGlobals();
  toast.success.mockClear();
});

const save = () => fireEvent.click(screen.getByRole('button', { name: 'Save' }));

describe('BrandingSettings', () => {
  it('loads the settings and saves them unchanged against the loaded version', async () => {
    render(<BrandingSettings />);
    expect(await screen.findByLabelText('Product name')).toHaveProperty('value', 'Acme Q');
    expect(screen.getByText('Acme')).toBeTruthy();
    save();
    await waitFor(() => expect(puts).toHaveLength(1));
    expect(puts[0]).toEqual({
      expectedVersion: 7,
      branding: { productName: 'Acme Q', theme: { light: { primary: '#0B5FFF' }, dark: {} } },
    });
    await waitFor(() => expect(toast.success).toHaveBeenCalledWith('Branding saved'));
  });

  it('previews the product name and theme as the admin types, without saving', async () => {
    render(<BrandingSettings />);
    fireEvent.change(await screen.findByLabelText('Product name'), { target: { value: 'Acme Insights' } });
    const light = screen.getByTestId('preview-light');
    // Without a logo the header slot is the Query wordmark, named by the product.
    expect(within(light).getByRole('img', { name: 'Acme Insights' })).toBeTruthy();
    expect(within(light).getByText(/Ask Acme Insights about/)).toBeTruthy();
    expect(light.style.getPropertyValue('--primary')).toBe('#0B5FFF');

    fireEvent.click(screen.getByRole('button', { name: 'Add dark colour' }));
    fireEvent.change(screen.getByLabelText('Dark property 1 name'), { target: { value: '--accent' } });
    fireEvent.change(screen.getByLabelText('Dark property 1 value'), { target: { value: 'oklch(0.7 0.1 250)' } });
    expect(screen.getByTestId('preview-dark').style.getPropertyValue('--accent')).toBe('oklch(0.7 0.1 250)');
    expect(puts).toHaveLength(0);
  });

  it('keeps unsafe theme values out of the preview', async () => {
    render(<BrandingSettings />);
    fireEvent.change(await screen.findByLabelText('Light property 1 value'), { target: { value: 'url(https://evil.example/x)' } });
    expect(screen.getByTestId('preview-light').style.getPropertyValue('--primary')).toBe('');
  });

  it('starts each preview from its own theme defaults, not the page theme or saved overrides', async () => {
    // jsdom doesn't inherit custom properties, so read what each preview's
    // wrapper declares itself; in a browser anything undeclared comes from <html>.
    const css = readFileSync(join(process.cwd(), 'src/app/globals.css'), 'utf8');
    const style = document.createElement('style');
    style.textContent = (css.match(/^(?::root|\.dark)\b[^{]*\{[^}]*\}/gm) ?? []).join('\n');
    document.head.append(style);
    document.documentElement.classList.add('dark');
    try {
      render(<BrandingSettings />);
      // Clear the saved light override in the draft: the preview must fall back to the default.
      fireEvent.click(await screen.findByRole('button', { name: 'Remove light property 1' }));
      const light = screen.getByTestId('preview-light');
      expect(light.style.getPropertyValue('--primary')).toBe('');
      const declared = (el: Element, name: string) => getComputedStyle(el.parentElement!).getPropertyValue(name).trim();
      expect(declared(light, '--background')).toBe('oklch(1 0 0)');
      expect(declared(light, '--primary')).toBe('#4451f5');
      expect(declared(screen.getByTestId('preview-dark'), '--background')).toBe('oklch(0.1 0 0)');
    } finally {
      document.documentElement.classList.remove('dark');
      style.remove();
    }
  });

  it('sends theme names without "--", drops blank rows and removed ones', async () => {
    render(<BrandingSettings />);
    await screen.findByLabelText('Product name');
    fireEvent.click(screen.getByRole('button', { name: 'Remove light property 1' }));
    fireEvent.click(screen.getByRole('button', { name: 'Add light colour' }));
    fireEvent.click(screen.getByRole('button', { name: 'Add dark colour' }));
    fireEvent.change(screen.getByLabelText('Dark property 1 name'), { target: { value: '--primary' } });
    fireEvent.change(screen.getByLabelText('Dark property 1 value'), { target: { value: ' #fff ' } });
    save();
    await waitFor(() => expect(puts).toHaveLength(1));
    expect((puts[0].branding as { theme: unknown }).theme).toEqual({ light: {}, dark: { primary: '#fff' } });
  });

  it('uploads a logo and saves the config pointing at it', async () => {
    render(<BrandingSettings />);
    const logo = (await screen.findAllByRole('group')).find((g) => within(g).queryByText('Logo'))!;
    fireEvent.click(within(logo).getByLabelText('Uploaded image'));
    expect(within(logo).getByText('Nothing uploaded yet.')).toBeTruthy();
    const file = new File([new Uint8Array([0x89, 0x50])], 'logo.png', { type: 'image/png' });
    fireEvent.change(screen.getByLabelText('Upload logo'), { target: { files: [file] } });
    await waitFor(() => expect(uploads).toHaveLength(1));
    expect(uploads[0].url).toBe('/api/admin/brand-assets/logo');
    expect(uploads[0].file.name).toBe('logo.png');
    const img = await within(logo).findByAltText('Uploaded logo');
    expect(img.getAttribute('src')).toBe('/api/admin/brand-assets/logo?v=abc');
    expect(within(screen.getByTestId('preview-light')).getByAltText('Acme Q').getAttribute('src')).toBe('/api/admin/brand-assets/logo?v=abc');
    // /brand-icon is cached for five minutes at a stable URL (brand-icon/route.ts).
    expect(within(logo).getByText(/a new upload reaches everyone within a few minutes\./)).toBeTruthy();

    save();
    await waitFor(() => expect(puts).toHaveLength(1));
    expect(puts[0].branding).toMatchObject({ logoUrl: 'asset:logo' });
  });

  it('shows an upload refusal', async () => {
    uploadResponse = { status: 415, body: { error: "SVG isn't accepted: it can carry scripts." } };
    render(<BrandingSettings />);
    const favicon = (await screen.findAllByRole('group')).find((g) => within(g).queryByText('Favicon'))!;
    fireEvent.click(within(favicon).getByLabelText('Uploaded image'));
    fireEvent.change(screen.getByLabelText('Upload favicon'), { target: { files: [new File(['<svg/>'], 'f.svg')] } });
    expect(await within(favicon).findByRole('alert')).toHaveProperty('textContent', "SVG isn't accepted: it can carry scripts.");
  });

  it('edits a URL image, and removing it sends none', async () => {
    loaded.branding!.faviconUrl = 'https://cdn.acme.com/f.png';
    loaded.branding!.logoUrl = 'asset:logo';
    loaded.assets.logo = LOGO;
    render(<BrandingSettings />);
    expect(await screen.findByLabelText('Favicon URL')).toHaveProperty('value', 'https://cdn.acme.com/f.png');
    const logo = screen.getAllByRole('group').find((g) => within(g).queryByText('Logo'))!;
    expect(within(logo).getByLabelText('Uploaded image')).toHaveProperty('checked', true);
    fireEvent.click(within(logo).getByLabelText('None (Query logo)'));
    save();
    await waitFor(() => expect(puts).toHaveLength(1));
    expect(puts[0].branding).toMatchObject({ faviconUrl: 'https://cdn.acme.com/f.png' });
    expect(puts[0].branding).not.toHaveProperty('logoUrl');
  });

  it('shows validation issues, and a reload on a stale save', async () => {
    putResponse = { status: 409, body: { error: 'The org config was saved by someone else' } };
    render(<BrandingSettings />);
    await screen.findByLabelText('Product name');
    save();
    expect(await screen.findByText('The org config was saved by someone else')).toBeTruthy();
    expect(screen.getByRole('button', { name: 'Reload' })).toBeTruthy();

    putResponse = { status: 400, body: { error: 'Invalid branding settings', issues: [{ path: 'theme.light.primary', message: 'A CSS value that loads nothing' }] } };
    save();
    expect(await screen.findByText('theme.light.primary: A CSS value that loads nothing')).toBeTruthy();
  });

  it('warns that saving the pack makes it admin-owned', async () => {
    loaded.packOwned = true;
    render(<BrandingSettings />);
    expect(await screen.findByText(/pack will no\s+longer re-sync/)).toBeTruthy();
  });

  it('asks for an import when nothing is stored, and offers no form', async () => {
    loaded = { ...loaded, version: null, branding: null, companyName: null };
    render(<BrandingSettings />);
    expect(await screen.findByText(/No org config is saved yet/)).toBeTruthy();
    expect(screen.queryByRole('button', { name: 'Save' })).toBeNull();
  });

  it('explains an invalid stored section instead of editing it', async () => {
    loaded = { ...loaded, branding: null, error: 'branding.logoUrl: Must be an https:// URL' };
    render(<BrandingSettings />);
    expect(await screen.findByText(/don.t validate/)).toBeTruthy();
    expect(screen.getByText('branding.logoUrl: Must be an https:// URL')).toBeTruthy();
    expect(screen.queryByRole('button', { name: 'Save' })).toBeNull();
  });
});
