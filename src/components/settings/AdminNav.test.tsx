// @vitest-environment jsdom
import { afterEach, describe, expect, it, vi } from 'vitest';
import { cleanup, render, screen } from '@testing-library/react';

const pathname = vi.hoisted(() => ({ current: '/settings/admin/company' }));
vi.mock('next/navigation', () => ({ usePathname: () => pathname.current }));

const { AdminNav } = await import('./AdminNav');

const ITEMS = [
  { href: '/settings/admin/company', label: 'Company & sign-in' },
  { href: '/settings/admin/users', label: 'Users' },
];

afterEach(cleanup);

describe('AdminNav', () => {
  it('links every entry it is given, and back to the Settings tab that opens Admin', () => {
    render(<AdminNav items={ITEMS} />);
    const nav = screen.getByRole('navigation', { name: 'Admin' });
    expect([...nav.querySelectorAll('a')].map((a) => a.getAttribute('href'))).toEqual([
      '/settings?tab=organization',
      '/settings/admin/company',
      '/settings/admin/users',
    ]);
  });

  it('sits beside the page by the width it has, not the viewport', () => {
    render(<AdminNav items={ITEMS} />);
    const nav = screen.getByRole('navigation', { name: 'Admin' });
    expect(nav.className).toContain('@3xl:w-52');
    expect(nav.className).not.toContain('md:w-52');
  });

  it('marks the current page, including its sub-pages', () => {
    pathname.current = '/settings/admin/users/123';
    render(<AdminNav items={ITEMS} />);
    expect(screen.getByRole('link', { name: 'Users' }).getAttribute('aria-current')).toBe('page');
    expect(screen.getByRole('link', { name: 'Company & sign-in' }).getAttribute('aria-current')).toBeNull();
  });
});
