// @vitest-environment jsdom
import { afterEach, describe, expect, it, vi } from 'vitest';
import { cleanup, render, screen, waitFor } from '@testing-library/react';

const { ConnectWarehouseNotice } = await import('./ConnectWarehouseNotice');

function serve(response: Response | Error) {
  vi.stubGlobal('fetch', vi.fn(async () => {
    if (response instanceof Error) throw response;
    return response;
  }));
}
const json = (body: unknown, status = 200) => new Response(JSON.stringify(body), { status });

afterEach(() => {
  cleanup();
  vi.unstubAllGlobals();
});

describe('ConnectWarehouseNotice', () => {
  it('links admins to the setup page when no warehouse is configured', async () => {
    serve(json({ configured: false, canSetUp: true }));
    render(<ConnectWarehouseNotice />);
    expect(await screen.findByText('Connect a database', { selector: 'p' })).toBeTruthy();
    expect(screen.getByRole('link', { name: 'Connect a database' }).getAttribute('href')).toBe('/settings/admin/databases');
    expect(fetch).toHaveBeenCalledWith('/api/warehouse/status', expect.anything());
  });

  it('tells members to ask an admin, without a link', async () => {
    serve(json({ configured: false, canSetUp: false }));
    render(<ConnectWarehouseNotice />);
    expect(await screen.findByText(/Ask an admin to connect one in Settings/)).toBeTruthy();
    expect(screen.queryByRole('link')).toBeNull();
  });

  it.each([
    ['a warehouse is configured', () => serve(json({ configured: true, canSetUp: true }))],
    ['the status request fails', () => serve(json({ error: 'Unauthorized' }, 401))],
    ['the network fails', () => serve(new Error('offline'))],
  ])('renders nothing when %s', async (_case, setup) => {
    setup();
    const { container } = render(<ConnectWarehouseNotice />);
    await waitFor(() => expect(fetch).toHaveBeenCalled());
    await new Promise((r) => setTimeout(r, 0));
    expect(container.innerHTML).toBe('');
  });
});
