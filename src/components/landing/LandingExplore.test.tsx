// @vitest-environment jsdom
import { Profiler } from 'react';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { cleanup, fireEvent, render, screen, waitFor, within } from '@testing-library/react';
import type { PublicDashboardSummary, WorkflowSummary } from '@/types';

vi.mock('next/navigation', () => ({ useRouter: () => ({ push: () => {} }) }));

const { LandingExplore } = await import('./LandingExplore');

function dashboard(title: string): PublicDashboardSummary {
  return {
    id: title,
    title,
    description: null,
    thumbnail: null,
    updated_at: '2026-11-01T00:00:00.000Z',
    created_at: '2026-11-01T00:00:00.000Z',
    widget_count: 1,
    author: { id: 'u1', email: 'alice@example.com' },
    bookmark_count: 0,
    certified_by: null,
    certified_at: null,
  };
}

function app(name: string, extra: Partial<WorkflowSummary> = {}): WorkflowSummary {
  return {
    id: name,
    user_id: 'u1',
    name,
    description: null,
    visibility: 'org',
    has_app: true,
    has_thumbnail: false,
    author_email: 'alice@example.com',
    created_at: '2026-11-01T00:00:00.000Z',
    updated_at: '2026-11-01T00:00:00.000Z',
    role: 'viewer',
    ...extra,
  } as WorkflowSummary;
}

/** Serves /api/dashboards/public (narrowed by any ?prompt= term in the title, like the API) and /api/workflows. */
function serve({
  dashboards = [] as PublicDashboardSummary[],
  hasMore = false,
  own = [] as WorkflowSummary[],
  shared = [] as WorkflowSummary[],
  publicApps = [] as WorkflowSummary[],
}) {
  vi.stubGlobal('fetch', vi.fn(async (input: string) => {
    const url = new URL(input, 'http://localhost');
    if (url.pathname === '/api/workflows') {
      return new Response(JSON.stringify({ own, shared, public: publicApps }));
    }
    const terms = (url.searchParams.get('prompt') ?? '').split(' ').filter(Boolean);
    const matches = terms.length ? dashboards.filter((d) => terms.some((t) => d.title.toLowerCase().includes(t))) : dashboards;
    return new Response(JSON.stringify({ dashboards: matches, has_more: !terms.length && hasMore }));
  }));
}

beforeEach(() => localStorage.clear());

afterEach(() => {
  cleanup();
  vi.unstubAllGlobals();
});

describe('LandingExplore', () => {
  it('renders nothing for an org with no dashboards or apps, even while typing', async () => {
    serve({ own: [app('Mine', { visibility: 'private', role: 'owner' })] });
    const onRender = vi.fn();
    const { container, rerender } = render(
      <Profiler id="explore" onRender={onRender}>
        <LandingExplore />
      </Profiler>,
    );
    await waitFor(() => expect(fetch).toHaveBeenCalledTimes(2));
    await waitFor(() => expect(onRender.mock.calls.map(([, phase]) => phase)).toContain('update'));
    rerender(
      <Profiler id="explore" onRender={onRender}>
        <LandingExplore query="revenue" />
      </Profiler>,
    );
    await waitFor(() => expect(fetch).toHaveBeenCalledTimes(3));
    expect(container.innerHTML).toBe('');
  });

  it("shows dashboards and the org's apps as tabs, with counts", async () => {
    serve({
      dashboards: [dashboard('Revenue'), dashboard('Churn')],
      hasMore: true,
      own: [app('My org app', { visibility: 'org', role: 'owner', updated_at: '2026-11-04T00:00:00.000Z' }), app('My private app', { visibility: 'private', role: 'owner' })],
      // An org-visible app the user was invited to edit comes back in `shared`, not `public`.
      shared: [app('Shared org app', { role: 'editor', updated_at: '2026-11-03T00:00:00.000Z' }), app('Shared privately', { visibility: 'private', role: 'editor' })],
      publicApps: [app('Team app', { updated_at: '2026-11-02T00:00:00.000Z' })],
    });
    render(<LandingExplore />);
    const dashboardsTab = await screen.findByRole('tab', { name: /Dashboards/ });
    expect(dashboardsTab.textContent).toBe('Dashboards2+');
    expect(screen.getByRole('tab', { name: /Apps/ }).textContent).toBe('Apps3');
    expect(within(screen.getByRole('tabpanel')).getAllByRole('heading').map((h) => h.textContent)).toEqual(['Revenue', 'Churn']);
    expect(screen.getByRole('link', { name: 'See all' }).getAttribute('href')).toBe('/dashboard?tab=explore');
    expect(screen.getByRole('link', { name: /See all dashboards/ }).getAttribute('href')).toBe('/dashboard?tab=explore');

    // Radix tabs activate on mousedown.
    fireEvent.mouseDown(screen.getByRole('tab', { name: /Apps/ }));
    expect(within(screen.getByRole('tabpanel')).getAllByRole('heading').map((h) => h.textContent)).toEqual(['My org app', 'Shared org app', 'Team app']);
    expect(screen.getByRole('link', { name: 'See all' }).getAttribute('href')).toBe('/workflows?tab=explore');
  });

  it('shows one kind as a plain heading, without tabs', async () => {
    serve({ publicApps: [app('Team app')] });
    render(<LandingExplore />);
    expect((await screen.findByRole('heading', { level: 2 })).textContent).toBe('Explore apps');
    expect(screen.queryByRole('tablist')).toBeNull();
  });

  it('narrows both lists to the prompt, and shows the list that has matches', async () => {
    serve({ dashboards: [dashboard('Revenue'), dashboard('Churn')], publicApps: [app('Revenue explorer'), app('Cohort explorer')] });
    const { rerender } = render(<LandingExplore />);
    await screen.findByRole('tablist');

    rerender(<LandingExplore query="revenue" />);
    expect(await screen.findByText('1 dashboard and 1 app match your prompt: open one before creating a new one')).toBeTruthy();

    rerender(<LandingExplore query="explorer" />);
    expect(await screen.findByText('2 apps match your prompt: open one before creating a new one')).toBeTruthy();
    expect(screen.getByRole('tab', { name: /Apps/ }).getAttribute('aria-selected')).toBe('true');
    expect((screen.getByRole('tab', { name: /Dashboards/ }) as HTMLButtonElement).disabled).toBe(true);

    rerender(<LandingExplore query="zzqx" />);
    expect(await screen.findByText('Nothing existing matches your prompt. Send it to create something new.')).toBeTruthy();
    expect(screen.queryByRole('tabpanel')).toBeNull();
  });

  it('matches a sentence-length prompt by its key words, ranking apps by how many hit', async () => {
    serve({
      dashboards: [dashboard('Revenue'), dashboard('Churn')],
      publicApps: [app('Pipeline by region'), app('Revenue by region'), app('Churn early-warning')],
    });
    const { rerender } = render(<LandingExplore />);
    await screen.findByRole('tablist');

    rerender(<LandingExplore query="Show me revenue by region for last quarter" />);
    expect(await screen.findByText('1 dashboard and 2 apps match your prompt: open one before creating a new one')).toBeTruthy();
    expect(fetch).toHaveBeenLastCalledWith('/api/dashboards/public?limit=20&prompt=revenue+region+last+quarter', expect.anything());

    fireEvent.mouseDown(screen.getByRole('tab', { name: /Apps/ }));
    expect(within(screen.getByRole('tabpanel')).getAllByRole('heading').map((h) => h.textContent)).toEqual([
      'Revenue by region',
      'Pipeline by region',
    ]);
  });

  it('keeps the Dashboards tab when a prompt typed before the first load matches none', async () => {
    serve({ dashboards: [dashboard('Revenue')] });
    render(<LandingExplore query="zzqx" />);
    expect(await screen.findByText('Nothing existing matches your prompt. Send it to create something new.')).toBeTruthy();
    expect((await screen.findByRole('heading', { level: 2 })).textContent).toBe('Explore dashboards');
  });

  it('neither narrows nor refetches for filler words alone', async () => {
    serve({ dashboards: [dashboard('Revenue')], publicApps: [app('Team app')] });
    const { rerender } = render(<LandingExplore />);
    await screen.findByRole('tablist');
    const calls = vi.mocked(fetch).mock.calls.length;

    rerender(<LandingExplore query="show me the" />);
    await new Promise((resolve) => setTimeout(resolve, 400));
    expect(vi.mocked(fetch).mock.calls.length).toBe(calls);
    expect(screen.queryByText(/match your prompt/)).toBeNull();
  });

  it('collapses to one line that still reports matches, and remembers it', async () => {
    serve({ dashboards: [dashboard('Revenue')], hasMore: true, publicApps: [app('Team app')] });
    const { rerender, unmount } = render(<LandingExplore />);
    fireEvent.click(await screen.findByRole('button', { name: 'Hide' }));

    const toggle = screen.getByRole('button', { expanded: false });
    expect(toggle.textContent).toBe('Explore · 1+ dashboards · 1 app');
    expect(screen.queryByRole('tabpanel')).toBeNull();

    rerender(<LandingExplore query="revenue" />);
    await waitFor(() => expect(screen.getByRole('button', { expanded: false }).textContent).toBe('1 dashboard matches your prompt'));

    unmount();
    render(<LandingExplore />);
    fireEvent.click(await screen.findByRole('button', { expanded: false }));
    expect(screen.getByRole('tablist')).toBeTruthy();
  });

  it('keeps an app bookmarked here once the section is hidden and shown again', async () => {
    serve({ dashboards: [dashboard('Revenue')], publicApps: [app('Team app')] });
    render(<LandingExplore />);
    fireEvent.mouseDown(await screen.findByRole('tab', { name: /Apps/ }));
    fireEvent.click(screen.getByRole('button', { name: 'Bookmark to My Apps' }));
    await waitFor(() => expect(fetch).toHaveBeenCalledWith('/api/workflows/Team app/bookmark', { method: 'POST' }));
    await waitFor(() => expect(screen.getByRole('button', { name: 'Remove bookmark' }).getAttribute('aria-pressed')).toBe('true'));

    // Hiding unmounts the cards; shown again, they start from the section's list.
    fireEvent.click(screen.getByRole('button', { name: 'Hide' }));
    fireEvent.click(screen.getByRole('button', { expanded: false }));
    expect(screen.getByRole('button', { name: 'Remove bookmark' }).getAttribute('aria-pressed')).toBe('true');
  });

  it('keeps keyboard focus on the toggle as it hides and shows', async () => {
    serve({ dashboards: [dashboard('Revenue')], publicApps: [app('Team app')] });
    render(<LandingExplore />);
    fireEvent.click(await screen.findByRole('button', { name: 'Hide' }));
    expect(document.activeElement).toBe(screen.getByRole('button', { expanded: false }));
    fireEvent.click(screen.getByRole('button', { expanded: false }));
    expect(document.activeElement).toBe(screen.getByRole('button', { name: 'Hide' }));
  });
});
