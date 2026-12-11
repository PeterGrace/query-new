// @vitest-environment jsdom
import { cleanup, render, screen, within } from '@testing-library/react';
import { afterEach, beforeAll, describe, expect, it, vi } from 'vitest';

beforeAll(() => {
  // jsdom has none of these; the demos only need them to exist.
  vi.stubGlobal('IntersectionObserver', class { observe() {} disconnect() {} });
  vi.stubGlobal('ResizeObserver', class { observe() {} disconnect() {} });
  vi.stubGlobal('matchMedia', (query: string) => ({ matches: false, media: query, addEventListener() {}, removeEventListener() {} }));
});

const { default: MarketingRoute, metadata } = await import('./page');

afterEach(() => cleanup());

describe('/marketing', () => {
  it('leads with "Ask your data anything" and sends every call to action to sign-in', () => {
    render(<MarketingRoute />);
    expect(screen.getByRole('heading', { level: 1 }).textContent).toMatch(/Ask your\s*data anything/);
    const nav = screen.getByRole('navigation', { name: 'Main' });
    expect(within(nav).getByRole('link', { name: 'Sign in' }).getAttribute('href')).toBe('/login');
    const starts = screen.getAllByRole('link', { name: /Get started/ });
    expect(starts).toHaveLength(3); // nav, hero, final CTA
    for (const link of starts) expect(link.getAttribute('href')).toBe('/login');
    expect(metadata.title).toMatch(/query\.new/);
  });

  it('has a section for each nav link', () => {
    const { container } = render(<MarketingRoute />);
    for (const id of ['accuracy', 'customize', 'context', 'collaboration']) {
      expect(container.querySelector(`#${id}`), id).not.toBeNull();
    }
    expect(screen.getByRole('heading', { name: 'Give your team the power of data analysis today' })).toBeTruthy();
  });

  it('labels each demo for screen readers', () => {
    render(<MarketingRoute />);
    // Market size, TAM, config files, launch metros, and the footer's "Query by bolt.new" logo.
    expect(screen.getAllByRole('img').filter((el) => el.getAttribute('aria-label'))).toHaveLength(5);
  });
});
