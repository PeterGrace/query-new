// @vitest-environment jsdom
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { cleanup, fireEvent, render, screen } from '@testing-library/react';
import type { Dashboard } from '@/types';

const sidebar = vi.hoisted(() => ({ signedIn: true }));
vi.mock('@/hooks/useSidebar', () => ({ useSidebar: () => sidebar }));

const { DashboardHeader } = await import('./DashboardHeader');

const DASHBOARD = {
  id: 'd1',
  user_id: 'u1',
  session_id: 's1',
  title: 'Revenue',
  description: null,
  layout_config: { columns: 12 },
  filter_definitions: [],
  filter_values: {},
  is_public: true,
  org_can_edit: false,
  view_access: 'public',
  edit_access: 'private',
  thumbnail: null,
  active_version_id: null,
  certified_by: null,
  certified_at: null,
  created_at: '2026-11-01T00:00:00Z',
  updated_at: '2026-11-01T00:00:00Z',
} as unknown as Dashboard;

function renderHeader({ dashboard = DASHBOARD, isOwner = false, onRequestCertification, canRefresh, onRefresh }: {
  dashboard?: Dashboard;
  isOwner?: boolean;
  onRequestCertification?: () => void;
  canRefresh?: boolean;
  onRefresh?: () => void;
} = {}) {
  return render(
    <DashboardHeader
      dashboard={dashboard}
      isOwner={isOwner}
      canEdit={isOwner}
      onRequestCertification={onRequestCertification}
      onTitleChange={() => {}}
      onRefresh={onRefresh ?? (() => {})}
      canRefresh={canRefresh}
      onTogglePublic={() => {}}
      onToggleOrgCanEdit={() => {}}
      chatOpen={false}
      onToggleChat={() => {}}
    />,
  );
}

beforeEach(() => {
  vi.stubGlobal('fetch', vi.fn(async () => new Response('{}', { status: 200 })));
});

afterEach(() => {
  cleanup();
  vi.unstubAllGlobals();
  sidebar.signedIn = true;
});

describe('DashboardHeader back link', () => {
  it('goes to the dashboard list for a signed-in viewer', () => {
    renderHeader();
    expect(screen.getByRole('link', { name: 'Back to dashboards' }).getAttribute('href')).toBe('/dashboard');
  });

  it('is absent for a signed-out viewer of a public dashboard, whom /dashboard would send to login', () => {
    sidebar.signedIn = false;
    renderHeader();
    expect(screen.queryByRole('link', { name: 'Back to dashboards' })).toBeNull();
  });
});

describe('DashboardHeader certification staleness', () => {
  const certified = (staleness: Dashboard['certification_staleness']) =>
    ({ ...DASHBOARD, certified_by: 'u1', certified_at: '2026-07-01T00:00:00Z', certification_staleness: staleness }) as Dashboard;
  const EDITED = { version_number: 4, changed_widgets: 2, added_widgets: 0, removed_widgets: 0, title_changed: false };

  it('says nothing for a fresh certification', () => {
    renderHeader({ dashboard: certified({ edited: null, recertify_due_at: '2026-09-29T00:00:00Z', recertify_due: false }), isOwner: true, onRequestCertification: () => {} });
    expect(screen.queryByText('Re-certification due')).toBeNull();
    expect(screen.queryByText('Edited since certification')).toBeNull();
    expect(screen.queryByRole('button', { name: 'Re-certify' })).toBeNull();
  });

  it('flags a certification that has come due', () => {
    renderHeader({ dashboard: certified({ edited: null, recertify_due_at: '2026-09-29T00:00:00Z', recertify_due: true }) });
    expect(screen.getByText('Re-certification due')).toBeTruthy();
  });

  it('flags a certification whose certified content was edited, with what changed', () => {
    renderHeader({ dashboard: certified({ edited: EDITED, recertify_due_at: null, recertify_due: false }) });
    expect(screen.getByText('Edited since certification').getAttribute('title')).toBe(
      'Edited since certification: 2 charts changed since v4',
    );
  });

  it('offers the owner Re-certify on a stale certification', () => {
    const onRequestCertification = vi.fn();
    renderHeader({ dashboard: certified({ edited: null, recertify_due_at: '2026-09-29T00:00:00Z', recertify_due: true }), isOwner: true, onRequestCertification });
    fireEvent.click(screen.getByRole('button', { name: 'Re-certify' }));
    expect(onRequestCertification).toHaveBeenCalledOnce();
  });

  it('does not offer Re-certify to anyone but the owner', () => {
    renderHeader({ dashboard: certified({ edited: null, recertify_due_at: '2026-09-29T00:00:00Z', recertify_due: true }) });
    expect(screen.queryByRole('button', { name: 'Re-certify' })).toBeNull();
  });
});

describe('DashboardHeader refresh button', () => {
  it('refreshes by default', () => {
    const onRefresh = vi.fn();
    renderHeader({ onRefresh });
    fireEvent.click(screen.getByRole('button', { name: 'Refresh data' }));
    expect(onRefresh).toHaveBeenCalledTimes(1);
  });

  it('is disabled with an explanation for a snapshot-only viewer', () => {
    const onRefresh = vi.fn();
    renderHeader({ canRefresh: false, onRefresh });
    const button = screen.getByRole('button', { name: 'Refresh data' }) as HTMLButtonElement;
    expect(button.disabled).toBe(true);
    expect(button.title).toMatch(/Snapshot only/);
    fireEvent.click(button);
    expect(onRefresh).not.toHaveBeenCalled();
  });
});
