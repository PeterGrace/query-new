// @vitest-environment jsdom
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { act, cleanup, render, screen } from '@testing-library/react';
import { SIDEBAR_COOKIE_NAME } from '@/lib/sidebar';

/**
 * The desktop panel on a page with a side panel of its own (a dashboard, an
 * app's chat): the rail there whatever the saved preference, openable for
 * that page only, and never saving that choice for every other page.
 */

const nav = { pathname: '/' };
vi.mock('next/navigation', () => ({ usePathname: () => nav.pathname }));
vi.mock('@/hooks/useIsMobile', () => ({ useIsMobile: () => false }));

const { SidebarProvider, useSidebar } = await import('./useSidebar');

function Probe() {
  const { isOpen, setOpen } = useSidebar();
  return (
    <>
      <span data-testid="open">{String(isOpen)}</span>
      <button onClick={() => setOpen(!isOpen)}>toggle</button>
    </>
  );
}
const toggle = () => act(() => screen.getByRole('button', { name: 'toggle' }).click());
const shown = () => screen.getByTestId('open').textContent;
const tree = () => (
  <SidebarProvider defaultOpen signedIn>
    <Probe />
  </SidebarProvider>
);

beforeEach(() => {
  document.cookie = `${SIDEBAR_COOKIE_NAME}=; max-age=0; path=/`;
});
afterEach(cleanup);

describe('the history panel on a page with its own side panel', () => {
  it('is the rail there although the saved preference is open', () => {
    nav.pathname = '/dashboard/d1';
    render(tree());
    expect(shown()).toBe('false');
  });

  it('opens for that page without saving it, and is the rail again on the next', () => {
    nav.pathname = '/workflows/w1/s1';
    const { rerender } = render(tree());
    toggle();
    expect(shown()).toBe('true');
    expect(document.cookie).not.toContain(SIDEBAR_COOKIE_NAME);
    nav.pathname = '/dashboard/d1';
    rerender(tree());
    expect(shown()).toBe('false');
  });

  it('leaves the saved preference to every other page', () => {
    nav.pathname = '/dashboard/d1';
    const { rerender } = render(tree());
    nav.pathname = '/workflows';
    rerender(tree());
    expect(shown()).toBe('true');
    toggle();
    expect(document.cookie).toContain(`${SIDEBAR_COOKIE_NAME}=closed`);
  });
});
