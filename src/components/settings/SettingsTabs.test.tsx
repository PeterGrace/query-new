// @vitest-environment jsdom
import { afterEach, describe, expect, it, vi } from 'vitest';
import { cleanup, fireEvent, render, screen } from '@testing-library/react';

const search = vi.hoisted(() => ({ current: '' }));
vi.mock('next/navigation', () => ({ useSearchParams: () => new URLSearchParams(search.current) }));

const { SettingsTabs } = await import('./SettingsTabs');

const GROUPS = [
  { id: 'account', label: 'Account', icon: null, content: <p>account panel</p> },
  { id: 'data', label: 'Data', icon: null, content: <p>data panel</p> },
] as const;

afterEach(() => {
  cleanup();
  search.current = '';
  vi.restoreAllMocks();
});

describe('SettingsTabs', () => {
  it('opens the tab named in ?tab=', () => {
    search.current = 'tab=data';
    render(<SettingsTabs groups={[...GROUPS]} />);
    expect(screen.getByRole('tab', { name: 'Data' }).getAttribute('aria-selected')).toBe('true');
    expect(screen.getByText('data panel')).toBeTruthy();
  });

  it('opens the first tab when ?tab= is missing or unknown', () => {
    search.current = 'tab=nope';
    render(<SettingsTabs groups={[...GROUPS]} />);
    expect(screen.getByRole('tab', { name: 'Account' }).getAttribute('aria-selected')).toBe('true');
  });

  // Beside the history panel a tablet-width viewport left the panel ~200px.
  it('puts the tabs beside the panel by the width it has, not the viewport', () => {
    render(<SettingsTabs groups={[...GROUPS]} />);
    const root = screen.getByRole('tablist').closest('[data-slot="tabs"]')!;
    expect(root.className).toContain('@3xl:flex-row');
    expect(root.className).not.toMatch(/(^|\s)md:flex-row/);
  });

  it('records the chosen tab in the URL without adding a history entry', () => {
    const replaceState = vi.spyOn(window.history, 'replaceState');
    const pushState = vi.spyOn(window.history, 'pushState');
    render(<SettingsTabs groups={[...GROUPS]} />);
    fireEvent.mouseDown(screen.getByRole('tab', { name: 'Data' }));
    expect(replaceState).toHaveBeenCalledWith(null, '', '/settings?tab=data');
    expect(pushState).not.toHaveBeenCalled();
  });
});
