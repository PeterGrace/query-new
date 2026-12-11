// @vitest-environment jsdom
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { cleanup, fireEvent, render, screen, waitFor } from '@testing-library/react';

/** A refresh draft's review over a fake /api/admin/onboarding/drafts/[id]/{review,apply}. */

const toast = vi.hoisted(() => ({ success: vi.fn(), error: vi.fn(), info: vi.fn() }));
vi.mock('sonner', () => ({ toast }));

const { RefreshReview } = await import('./RefreshReview');

const CUBE = { id: 'c-1', file: 'semantic.yaml', group: 'cubes', action: 'add', path: ['cubes'], value: { name: 'ANALYTICS.MARTS.SV_RENTALS' }, label: 'New cube ANALYTICS.MARTS.SV_RENTALS', provenance: { source: 'semantic_view', confidence: 'high' }, guesses: [] };
const METRIC = { id: 'm-1', file: 'semantic.yaml', group: 'metrics', action: 'add', path: ['metrics'], value: { name: 'NEW_RENTALS', kind: 'flow' }, label: 'New metric NEW_RENTALS', guesses: ['kind: guessed from the metric name; needs confirmation'] };
const DESCRIPTION = { id: 'd-1', file: 'semantic.yaml', group: 'descriptions', action: 'set', path: ['metrics', { name: 'GROSS_REVENUE' }, 'description'], value: 'Before refunds and discounts', before: 'Before refunds', label: 'Description of metric GROSS_REVENUE', guesses: [] };

let review: Record<string, unknown>;
let posts: { url: string; body: unknown }[];
let replies: Record<string, { status: number; body: unknown }>;

function json(body: unknown, status = 200) {
  return new Response(JSON.stringify(body), { status, headers: { 'Content-Type': 'application/json' } });
}

async function fakeApi(input: RequestInfo | URL, init?: RequestInit): Promise<Response> {
  const url = String(input);
  if (init?.method === 'POST') {
    posts.push({ url, body: JSON.parse(String(init.body)) });
    const reply = replies[url.split('/').at(-1)!];
    return json(reply.body, reply.status);
  }
  return json(review);
}

beforeEach(() => {
  review = { kind: 'refresh', version: 4, baseVersion: 4, changes: [CUBE, METRIC, DESCRIPTION] };
  posts = [];
  replies = { review: { status: 200, body: { ok: true, issues: [], changed: true } }, apply: { status: 200, body: { version: 5 } } };
  vi.stubGlobal('fetch', vi.fn(fakeApi));
});

afterEach(() => {
  cleanup();
  vi.unstubAllGlobals();
  vi.clearAllMocks();
});

describe('RefreshReview', () => {
  it('groups the new items under the version they are new since, apart from the description changes', async () => {
    render(<RefreshReview draftId="x" onApplied={() => {}} />);
    await screen.findByText('New since v4');
    expect(screen.getByTestId('group-cubes').textContent).toContain('New cube ANALYTICS.MARTS.SV_RENTALS');
    expect(screen.getByTestId('group-metrics').textContent).toContain('kind: guessed from the metric name; needs confirmation');
    const descriptions = screen.getByTestId('group-descriptions');
    expect(descriptions.textContent).toContain('Before refunds');
    expect(descriptions.textContent).toContain('Before refunds and discounts');
    expect(screen.queryByTestId('refresh-moved-on')).toBeNull();
  });

  it('saves only the changes left ticked', async () => {
    const onApplied = vi.fn();
    render(<RefreshReview draftId="x" onApplied={onApplied} />);
    await screen.findByText('New since v4');
    fireEvent.click(screen.getByRole('checkbox', { name: /New metric NEW_RENTALS/ }));
    fireEvent.click(screen.getByRole('button', { name: 'Save 2 of 3' }));
    await waitFor(() => expect(onApplied).toHaveBeenCalled());
    expect(posts).toEqual([{ url: '/api/admin/onboarding/drafts/x/apply', body: { expectedVersion: 4, accepted: ['c-1', 'd-1'] } }]);
    expect(toast.success).toHaveBeenCalledWith('Saved as org config version 5');
  });

  it('says that the changes left out are remembered when saving', async () => {
    render(<RefreshReview draftId="x" onApplied={() => {}} />);
    await screen.findByText('New since v4');
    expect(screen.getByText(/Changes you leave out are remembered when you save/)).toBeTruthy();
  });

  it('saves a review with none kept, so every change is remembered as dismissed', async () => {
    const onApplied = vi.fn();
    render(<RefreshReview draftId="x" onApplied={onApplied} />);
    await screen.findByText('New since v4');
    fireEvent.click(screen.getByRole('button', { name: 'Leave all out' }));
    fireEvent.click(screen.getByRole('button', { name: 'Save 0 of 3' }));
    await waitFor(() => expect(onApplied).toHaveBeenCalled());
    expect(posts).toEqual([{ url: '/api/admin/onboarding/drafts/x/apply', body: { expectedVersion: 4, accepted: [] } }]);
  });

  it('leaves every change out, or keeps every one, at once', async () => {
    render(<RefreshReview draftId="x" onApplied={() => {}} />);
    await screen.findByText('New since v4');
    fireEvent.click(screen.getByRole('button', { name: 'Leave all out' }));
    fireEvent.click(screen.getByRole('checkbox', { name: /New cube/ }));
    fireEvent.click(screen.getByRole('button', { name: 'Save 1 of 3' }));
    await waitFor(() => expect(posts).toEqual([{ url: '/api/admin/onboarding/drafts/x/apply', body: { expectedVersion: 4, accepted: ['c-1'] } }]));
    fireEvent.click(screen.getByRole('button', { name: 'Keep all' }));
    screen.getByRole('button', { name: 'Save 3 of 3' });
  });

  it('shows an issue on the change it is about, and offers a reload when the config moved on', async () => {
    replies.apply = { status: 400, body: { error: "The reviewed config can't be saved", issues: [{ section: 'm-1', file: 'semantic.yaml', path: 'metrics[0].cube', message: 'not a declared cube' }] } };
    render(<RefreshReview draftId="x" onApplied={() => {}} />);
    await screen.findByText('New since v4');
    fireEvent.click(screen.getByRole('button', { name: 'Save 3 of 3' }));
    expect((await screen.findByTestId('issues-m-1')).textContent).toBe('metrics[0].cube: not a declared cube');

    replies.apply = { status: 409, body: { error: 'The org config was saved by someone else' } };
    fireEvent.click(screen.getByRole('button', { name: 'Save 3 of 3' }));
    await screen.findByRole('button', { name: 'Reload' });
  });

  it('keeps the changes left out across a reload after the config moved on', async () => {
    replies.apply = { status: 409, body: { error: 'The org config was saved by someone else' } };
    render(<RefreshReview draftId="x" onApplied={() => {}} />);
    await screen.findByText('New since v4');
    fireEvent.click(screen.getByRole('checkbox', { name: /New metric NEW_RENTALS/ }));
    fireEvent.click(screen.getByRole('button', { name: 'Save 2 of 3' }));
    review = { ...review, version: 5 };
    fireEvent.click(await screen.findByRole('button', { name: 'Reload' }));
    await screen.findByTestId('refresh-moved-on');
    expect((screen.getByRole('checkbox', { name: /New metric NEW_RENTALS/ }) as HTMLInputElement).checked).toBe(false);
  });

  it('keeps the changes left out when the page reloads it for a newer version', async () => {
    const { rerender } = render(<RefreshReview draftId="x" onApplied={() => {}} />);
    await screen.findByText('New since v4');
    fireEvent.click(screen.getByRole('checkbox', { name: /New metric NEW_RENTALS/ }));
    review = { ...review, version: 5 };
    rerender(<RefreshReview draftId="x" onApplied={() => {}} reloadKey={1} />);
    await screen.findByTestId('refresh-moved-on');
    fireEvent.click(screen.getByRole('button', { name: 'Save 2 of 3' }));
    await waitFor(() => expect(posts).toEqual([{ url: '/api/admin/onboarding/drafts/x/apply', body: { expectedVersion: 5, accepted: ['c-1', 'd-1'] } }]));
  });

  it('says when the config has moved on since the draft, and when there is nothing new', async () => {
    review = { ...review, version: 6 };
    render(<RefreshReview draftId="x" onApplied={() => {}} />);
    expect((await screen.findByTestId('refresh-moved-on')).textContent).toBe('Drafted against v4; the config is now v6. Changes it already holds are left out.');
    cleanup();

    review = { ...review, changes: [] };
    render(<RefreshReview draftId="x" onApplied={() => {}} />);
    await screen.findByText(/^Nothing new/);
    expect(screen.queryByRole('button', { name: /Save/ })).toBeNull();
  });
});
