// @vitest-environment jsdom
import { afterEach, describe, expect, it, vi } from 'vitest';
import { act, cleanup, fireEvent, render, screen, waitFor } from '@testing-library/react';

/** /papers: a search's results are the latest request's, whatever order the responses land in. */

vi.mock('next/navigation', () => ({ useSearchParams: () => new URLSearchParams(), useRouter: () => ({ replace: vi.fn() }) }));
vi.mock('@/components/layout/AppShell', () => ({ AppShell: ({ children }: { children: React.ReactNode }) => <>{children}</> }));
vi.mock('@/components/paper/PaperCard', () => ({ PaperCard: ({ paper }: { paper: { title: string } }) => <div>{paper.title}</div> }));
vi.mock('@/components/paper/NewPaperButton', () => ({ NewPaperButton: () => null }));
vi.mock('@/components/labels/LabelFilter', () => ({
  LabelFilter: ({ onChange }: { onChange: (ids: string[]) => void }) => <button onClick={() => onChange(['l1', 'l2'])}>Pick labels</button>,
}));

const { default: PapersPage } = await import('./page');

afterEach(() => {
  cleanup();
  vi.unstubAllGlobals();
});

describe('PapersPage', () => {
  it("keeps a newer search's results when an older response lands after them", async () => {
    const replies = new Map<string, (title: string) => void>();
    vi.stubGlobal(
      'fetch',
      vi.fn(
        (url: string) =>
          new Promise<Response>((resolve) => {
            replies.set(new URL(url, 'https://q.example').searchParams.get('q') ?? '', (title) => resolve(Response.json({ papers: [{ id: title, title }] })));
          }),
      ),
    );
    render(<PapersPage />);
    await waitFor(() => expect(replies.has('')).toBe(true));
    fireEvent.change(screen.getByLabelText('Search papers'), { target: { value: 'rev' } });
    await waitFor(() => expect(replies.has('rev')).toBe(true));
    await act(async () => replies.get('rev')!('Revenue review'));
    expect(await screen.findByText('Revenue review')).toBeTruthy();
    // The first, unfiltered list comes back last.
    await act(async () => replies.get('')!('Every paper'));
    expect(screen.queryByText('Every paper')).toBeNull();
    expect(screen.getByText('Revenue review')).toBeTruthy();
  });

  it('asks for the papers carrying every picked label', async () => {
    const fetchMock = vi.fn(async () => Response.json({ papers: [] }));
    vi.stubGlobal('fetch', fetchMock);
    render(<PapersPage />);
    await waitFor(() => expect(fetchMock).toHaveBeenCalledTimes(1));
    fireEvent.click(screen.getByText('Pick labels'));
    await waitFor(() => expect(fetchMock).toHaveBeenCalledTimes(2));
    const url = new URL(String((fetchMock.mock.calls[1] as unknown[])[0]), 'https://q.example');
    expect(url.searchParams.get('labels')).toBe('l1,l2');
    expect(await screen.findByText('No papers have all these labels.')).toBeTruthy();
  });
});
