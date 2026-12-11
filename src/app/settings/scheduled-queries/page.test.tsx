// @vitest-environment jsdom
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { cleanup, render, screen } from '@testing-library/react';
import { stubScheduledQueriesFetch } from '@/components/scheduled-queries/__fixtures__/scheduled-queries';

/**
 * The scheduled queries page opens the run history a notification links to
 * (?history=<id>). The list is real; fetch is stubbed per URL.
 */

vi.mock('@/auth', () => ({ auth: async () => ({ user: { id: 'u1', email: 'test@example.com' } }) }));
vi.mock('next/navigation', () => ({
  redirect: vi.fn(),
  useRouter: () => ({ replace: vi.fn() }),
  usePathname: () => '/settings/scheduled-queries',
}));
vi.mock('@/components/layout/AppShell', () => ({ AppShell: ({ children }: { children: React.ReactNode }) => children }));
vi.mock('@/components/layout/BackLink', () => ({ BackLink: () => null }));

const { default: ScheduledQueriesPage } = await import('./page');

function page(history: string | string[] | undefined) {
  return ScheduledQueriesPage({ searchParams: Promise.resolve({ history }) });
}

beforeEach(() => {
  stubScheduledQueriesFetch();
});

afterEach(() => {
  cleanup();
  vi.unstubAllGlobals();
});

describe('ScheduledQueriesPage', () => {
  it('opens the first query when ?history= is repeated', async () => {
    render(await page(['q2', 'q1']));
    expect(await screen.findByText('Run History: Weekly churn')).toBeTruthy();
    expect(screen.queryByText('Run History: Daily signups')).toBeNull();
  });

  it("opens another notification's history when followed while already on the page", async () => {
    const { rerender } = render(await page('q1'));
    await screen.findByText('Run History: Daily signups');
    rerender(await page('q2'));
    expect(await screen.findByText('Run History: Weekly churn')).toBeTruthy();
    expect(screen.queryByText('Run History: Daily signups')).toBeNull();
  });
});
