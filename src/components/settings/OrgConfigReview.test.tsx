// @vitest-environment jsdom
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { cleanup, fireEvent, render, screen, waitFor, within } from '@testing-library/react';

/** Reviewing a ready draft over a fake /api/admin/onboarding/drafts/[id]/{review,apply}. */

const toast = vi.hoisted(() => ({ success: vi.fn(), error: vi.fn(), info: vi.fn() }));
vi.mock('sonner', () => ({ toast }));

const { OrgConfigReview } = await import('./OrgConfigReview');

const CATALOG = {
  id: 'catalog',
  file: 'org.yaml',
  key: 'catalog',
  draft: 'catalog:\n  answerSurface:\n    database: ANALYTICS\n',
  current: 'catalog:\n  answerSurface:\n    database: OLD\n',
  guesses: [],
};
const CUBES = {
  id: 'semantic.cubes',
  file: 'semantic.yaml',
  key: 'cubes',
  draft: 'cubes:\n  - name: ANALYTICS.MARTS.SV_REVENUE\n',
  current: null,
  guesses: [{ file: 'semantic.yaml', path: ['cubes', 0, 'name'], source: 'semantic_view', confidence: 'guess', note: 'name guessed' }],
};
const STARTERS = {
  id: 'org.starterQuestions',
  file: 'org.yaml',
  key: 'starterQuestions',
  parent: 'org',
  draft: '- What was revenue last month?\n- How many active customers do we have?\n',
  current: '- Own question?\n',
  guesses: [{ file: 'org.yaml', path: ['org', 'starterQuestions', 0], source: 'llm', confidence: 'guess' }],
};
const KNOWLEDGE = { id: 'knowledge', file: 'knowledge.md', key: null, draft: '# Acme\n', current: null, guesses: [] };

const PACK_REVIEW = {
  version: 7,
  packOwned: true,
  sections: [CATALOG, CUBES, KNOWLEDGE],
  details: {
    displayName: 'Example Co',
    allowedEmailDomains: ['example.com'],
    providers: [{ type: 'trusted-header', emailHeader: 'X-Auth-Request-Email' }],
  },
};
const EMPTY_REVIEW = {
  version: null,
  packOwned: false,
  sections: [KNOWLEDGE],
  details: { displayName: '', allowedEmailDomains: ['acme.com'], providers: [] },
};
const EDITED_CUBES = 'cubes:\n  - name: ANALYTICS.MARTS.SV_SALES\n';

let review: unknown;
let responses: Record<string, { status: number; body: unknown }>;
let requests: { method: string; url: string; body?: unknown }[];

function json(body: unknown, status = 200) {
  return new Response(JSON.stringify(body), { status, headers: { 'Content-Type': 'application/json' } });
}

async function fakeApi(input: RequestInfo | URL, init?: RequestInit): Promise<Response> {
  const url = String(input);
  const method = init?.method ?? 'GET';
  requests.push({ method, url, ...(init?.body ? { body: JSON.parse(String(init.body)) } : {}) });
  if (url === '/api/admin/org-secrets') return json({ available: true, secrets: [{ name: 'google', updatedAt: '2026-11-01' }] });
  if (method === 'GET') return json(review);
  const { status, body } = responses[url.split('/').pop()!];
  return json(body, status);
}

function posts(kind: 'review' | 'apply') {
  return requests.filter((r) => r.method === 'POST' && r.url === '/api/admin/onboarding/drafts/d-1/' + kind);
}

function decide(sectionId: string, action: 'Accept' | 'Edit' | 'Reject') {
  fireEvent.click(within(screen.getByTestId('section-' + sectionId)).getByRole('button', { name: action }));
}

/** As the apply route does: refuses a save unless it is against the latest version. A held GET answers only when released. */
function refuseStaleSaves(hold?: () => Promise<unknown> | undefined) {
  vi.stubGlobal(
    'fetch',
    vi.fn(async (input: RequestInfo | URL, init?: RequestInit) => {
      if (init?.method === 'POST' && String(input).endsWith('/apply')) {
        const { expectedVersion } = JSON.parse(String(init.body));
        responses.apply = expectedVersion === (review as { version: number }).version ? { status: 200, body: { version: 10 } } : { status: 409, body: { error: 'saved by someone else' } };
      }
      const held = !init?.method && String(input).endsWith('/review') ? hold?.() : undefined;
      if (held) {
        requests.push({ method: 'GET', url: String(input) });
        return json(await held);
      }
      return fakeApi(input, init);
    }),
  );
}

function field(label: string) {
  return (screen.getByLabelText(label) as HTMLInputElement).value;
}

beforeEach(() => {
  review = PACK_REVIEW;
  responses = { review: { status: 200, body: { ok: true, issues: [], changed: true } }, apply: { status: 200, body: { version: 8 } } };
  requests = [];
  vi.stubGlobal('fetch', vi.fn(fakeApi));
});

afterEach(() => {
  cleanup();
  vi.unstubAllGlobals();
  vi.clearAllMocks();
});

describe('OrgConfigReview', () => {
  it('shows each section with its guesses and current version, and the company details', async () => {
    render(<OrgConfigReview draftId="d-1" onApplied={vi.fn()} />);
    await screen.findByText('Company details');
    expect(screen.getByText('org.yaml: catalog')).toBeTruthy();
    expect(within(screen.getByTestId('section-semantic.cubes')).getByText('1 guessed, confirm')).toBeTruthy();
    expect(screen.getByText('cubes.0.name')).toBeTruthy();
    expect(within(screen.getByTestId('section-catalog')).getByText('Replaces the current one')).toBeTruthy();
    expect(within(screen.getByTestId('section-catalog')).getByText(/database: OLD/)).toBeTruthy();
    expect(screen.getByTestId('pack-owned')).toBeTruthy();
    expect((screen.getByLabelText('Company name') as HTMLInputElement).value).toBe('Example Co');
    expect((screen.getByLabelText('Allowed email domains') as HTMLInputElement).value).toBe('example.com');
    expect((screen.getByLabelText('Email header (optional)') as HTMLInputElement).value).toBe('X-Auth-Request-Email');
  });

  it('keeps decisions, edits and details when the page reloads it for a newer version', async () => {
    const onApplied = vi.fn();
    const { rerender } = render(<OrgConfigReview draftId="d-1" onApplied={onApplied} />);
    await screen.findByText('Company details');
    decide('catalog', 'Accept');
    decide('semantic.cubes', 'Edit');
    fireEvent.change(screen.getByLabelText('Edited semantic.yaml: cubes'), { target: { value: EDITED_CUBES } });
    decide('knowledge', 'Reject');
    fireEvent.change(screen.getByLabelText('Company name'), { target: { value: 'Example Co Inc' } });
    // Another save (a dismissal brought back) made version 8, admin-owned; the reloaded review shows it.
    review = { ...PACK_REVIEW, version: 8, packOwned: false };
    rerender(<OrgConfigReview draftId="d-1" onApplied={onApplied} reloadKey={1} />);
    await waitFor(() => expect(screen.queryByTestId('pack-owned')).toBeNull());
    fireEvent.click(screen.getByRole('button', { name: /Save as org config/ }));
    await waitFor(() => expect(onApplied).toHaveBeenCalled());
    expect(posts('apply')[0].body).toMatchObject({
      expectedVersion: 8,
      decisions: { catalog: { action: 'accept' }, 'semantic.cubes': { action: 'edit', text: EDITED_CUBES }, knowledge: { action: 'reject' } },
      details: { displayName: 'Example Co Inc' },
    });
  });

  describe('when another admin changed the company details before the page reloads it', () => {
    // Admin A opened version 7 with two domains; admin B removed acme.com (version 8); a dismissal brought back made version 9.
    const OPENED = { ...PACK_REVIEW, details: { ...PACK_REVIEW.details, allowedEmailDomains: ['example.com', 'acme.com'] } };
    const RELOADED = { ...PACK_REVIEW, version: 9, packOwned: false };

    beforeEach(() => {
      review = OPENED;
      refuseStaleSaves();
    });

    async function openThenReload(edit: () => void) {
      const onApplied = vi.fn();
      const { rerender } = render(<OrgConfigReview draftId="d-1" onApplied={onApplied} />);
      await screen.findByText('Company details');
      expect((screen.getByLabelText('Allowed email domains') as HTMLInputElement).value).toBe('example.com, acme.com');
      for (const s of ['catalog', 'semantic.cubes', 'knowledge']) decide(s, 'Accept');
      edit();
      review = RELOADED;
      rerender(<OrgConfigReview draftId="d-1" onApplied={onApplied} reloadKey={1} />);
      await waitFor(() => expect(screen.queryByTestId('pack-owned')).toBeNull());
      fireEvent.click(screen.getByRole('button', { name: /Save as org config/ }));
      return onApplied;
    }

    it('takes their change to details this admin left alone, keeping this admin\'s own edits', async () => {
      const onApplied = await openThenReload(() => fireEvent.change(screen.getByLabelText('Company name'), { target: { value: 'Example Co Inc' } }));
      await waitFor(() => expect(onApplied).toHaveBeenCalled());
      expect((screen.getByLabelText('Allowed email domains') as HTMLInputElement).value).toBe('example.com');
      expect(posts('apply')[0].body).toMatchObject({
        expectedVersion: 9,
        decisions: { catalog: { action: 'accept' }, 'semantic.cubes': { action: 'accept' }, knowledge: { action: 'accept' } },
        details: { displayName: 'Example Co Inc', allowedEmailDomains: ['example.com'] },
      });
    });

    it('does not save over their change to details this admin also edited', async () => {
      const onApplied = await openThenReload(() =>
        fireEvent.change(screen.getByLabelText('Allowed email domains'), { target: { value: 'example.com, acme.com, bolt.new' } }),
      );
      await screen.findByTestId('review-error');
      expect(onApplied).not.toHaveBeenCalled();
      // Sent against the version the edit was made on, so the server refuses it rather than restoring acme.com.
      expect(posts('apply')[0].body).toMatchObject({ expectedVersion: 7, details: { allowedEmailDomains: ['example.com', 'acme.com', 'bolt.new'] } });
      expect((screen.getByLabelText('Allowed email domains') as HTMLInputElement).value).toBe('example.com, acme.com, bolt.new');
    });

    it('says so as soon as the reload finds the clash, before a save', async () => {
      const { rerender } = render(<OrgConfigReview draftId="d-1" onApplied={vi.fn()} />);
      await screen.findByText('Company details');
      fireEvent.change(screen.getByLabelText('Allowed email domains'), { target: { value: 'bolt.new' } });
      review = RELOADED;
      rerender(<OrgConfigReview draftId="d-1" onApplied={vi.fn()} reloadKey={1} />);
      expect((await screen.findByTestId('review-error')).textContent).toContain('Someone else changed what you are editing here');
      expect(posts('apply')).toHaveLength(0);
      expect(screen.getByRole('button', { name: 'Reload' })).toBeTruthy();
    });

    it('keeps taking their changes over repeated reloads, keeping this admin\'s own edit', async () => {
      const onApplied = vi.fn();
      const { rerender } = render(<OrgConfigReview draftId="d-1" onApplied={onApplied} />);
      await screen.findByText('Company details');
      for (const s of ['catalog', 'semantic.cubes', 'knowledge']) decide(s, 'Accept');
      fireEvent.change(screen.getByLabelText('Company name'), { target: { value: 'Example Co Inc' } });
      review = { ...OPENED, version: 8 };
      rerender(<OrgConfigReview draftId="d-1" onApplied={onApplied} reloadKey={1} />);
      await waitFor(() => expect(requests.filter((r) => r.method === 'GET' && r.url.endsWith('/review'))).toHaveLength(2));
      review = { ...RELOADED, version: 9 };
      rerender(<OrgConfigReview draftId="d-1" onApplied={onApplied} reloadKey={2} />);
      await waitFor(() => expect(field('Allowed email domains')).toBe('example.com'));
      review = { ...RELOADED, version: 10, details: { ...RELOADED.details, providers: [{ type: 'trusted-header', emailHeader: 'X-Forwarded-Email' }] } };
      rerender(<OrgConfigReview draftId="d-1" onApplied={onApplied} reloadKey={3} />);
      await waitFor(() => expect(field('Email header (optional)')).toBe('X-Forwarded-Email'));
      expect(field('Company name')).toBe('Example Co Inc');
      expect(screen.queryByTestId('review-error')).toBeNull();
      fireEvent.click(screen.getByRole('button', { name: /Save as org config/ }));
      await waitFor(() => expect(onApplied).toHaveBeenCalled());
      expect(posts('apply')[0].body).toMatchObject({
        expectedVersion: 10,
        details: { displayName: 'Example Co Inc', allowedEmailDomains: ['example.com'], providers: [{ type: 'trusted-header', emailHeader: 'X-Forwarded-Email' }] },
      });
    });

    it('treats a detail edited back to its loaded value as untouched, taking their change', async () => {
      const onApplied = await openThenReload(() => {
        fireEvent.change(screen.getByLabelText('Allowed email domains'), { target: { value: 'bolt.new' } });
        fireEvent.change(screen.getByLabelText('Allowed email domains'), { target: { value: 'example.com,acme.com' } });
      });
      await waitFor(() => expect(onApplied).toHaveBeenCalled());
      expect(posts('apply')[0].body).toMatchObject({ expectedVersion: 9, details: { allowedEmailDomains: ['example.com'] } });
    });

    it('does not save over their change to a sign-in method this admin also edited', async () => {
      review = OPENED;
      const onApplied = vi.fn();
      const { rerender } = render(<OrgConfigReview draftId="d-1" onApplied={onApplied} />);
      await screen.findByText('Company details');
      for (const s of ['catalog', 'semantic.cubes', 'knowledge']) decide(s, 'Accept');
      fireEvent.change(screen.getByLabelText('Email header (optional)'), { target: { value: 'X-A' } });
      review = { ...OPENED, version: 9, packOwned: false, details: { ...OPENED.details, providers: [{ type: 'trusted-header', emailHeader: 'X-B' }] } };
      rerender(<OrgConfigReview draftId="d-1" onApplied={onApplied} reloadKey={1} />);
      await screen.findByTestId('review-error');
      fireEvent.click(screen.getByRole('button', { name: /Save as org config/ }));
      await waitFor(() => expect(posts('apply')).toHaveLength(1));
      expect(posts('apply')[0].body).toMatchObject({ expectedVersion: 7, details: { providers: [{ type: 'trusted-header', emailHeader: 'X-A' }] } });
      await waitFor(() => expect(screen.getByTestId('review-error').textContent).toContain('saved by someone else'));
      expect(onApplied).not.toHaveBeenCalled();
    });

    it('does not count the same sign-in method with its keys reordered as their change', async () => {
      const onApplied = vi.fn();
      const { rerender } = render(<OrgConfigReview draftId="d-1" onApplied={onApplied} />);
      await screen.findByText('Company details');
      for (const s of ['catalog', 'semantic.cubes', 'knowledge']) decide(s, 'Accept');
      fireEvent.change(screen.getByLabelText('Email header (optional)'), { target: { value: 'X-A' } });
      review = { ...OPENED, version: 9, packOwned: false, details: { ...OPENED.details, providers: [{ emailHeader: 'X-Auth-Request-Email', type: 'trusted-header' }] } };
      rerender(<OrgConfigReview draftId="d-1" onApplied={onApplied} reloadKey={1} />);
      await waitFor(() => expect(screen.queryByTestId('pack-owned')).toBeNull());
      expect(screen.queryByTestId('review-error')).toBeNull();
      fireEvent.click(screen.getByRole('button', { name: /Save as org config/ }));
      await waitFor(() => expect(onApplied).toHaveBeenCalled());
      expect(posts('apply')[0].body).toMatchObject({ expectedVersion: 9, details: { providers: [{ type: 'trusted-header', emailHeader: 'X-A' }] } });
    });
  });

  describe('when another admin changed a drafted section\'s current text before the page reloads it', () => {
    // Admin A opened version 7; admin B rewrote the current catalog (version 8); a dismissal brought back made version 9.
    const B_CATALOG = { ...CATALOG, current: 'catalog:\n  answerSurface:\n    database: B_CHOSE\n' };
    const RELOADED = { ...PACK_REVIEW, version: 9, packOwned: false, sections: [B_CATALOG, CUBES, KNOWLEDGE] };

    beforeEach(() => refuseStaleSaves());

    async function openThenReload(catalog: 'Accept' | 'Edit' | 'Reject') {
      const onApplied = vi.fn();
      const { rerender } = render(<OrgConfigReview draftId="d-1" onApplied={onApplied} />);
      await screen.findByText('Company details');
      decide('catalog', catalog);
      decide('semantic.cubes', 'Edit');
      fireEvent.change(screen.getByLabelText('Edited semantic.yaml: cubes'), { target: { value: EDITED_CUBES } });
      decide('knowledge', 'Accept');
      review = RELOADED;
      rerender(<OrgConfigReview draftId="d-1" onApplied={onApplied} reloadKey={1} />);
      await waitFor(() => expect(screen.queryByTestId('pack-owned')).toBeNull());
      return onApplied;
    }

    it.each(['Accept', 'Edit'] as const)('does not save a section kept as %s over their newer text', async (action) => {
      const onApplied = await openThenReload(action);
      expect(screen.getByTestId('review-error').textContent).toContain('Someone else changed what you are editing here');
      expect(within(screen.getByTestId('section-catalog')).getByText(/database: B_CHOSE/)).toBeTruthy();
      fireEvent.click(screen.getByRole('button', { name: /Save as org config/ }));
      await waitFor(() => expect(posts('apply')).toHaveLength(1));
      expect(posts('apply')[0].body).toMatchObject({ expectedVersion: 7, decisions: { catalog: { action: action.toLowerCase() } } });
      await waitFor(() => expect(screen.getByTestId('review-error').textContent).toContain('saved by someone else'));
      expect(onApplied).not.toHaveBeenCalled();
    });

    it.each([
      ['passes', { status: 200, body: { ok: true, issues: [], changed: true } }],
      ['fails', { status: 500, body: { error: 'Check failed' } }],
    ] as const)('keeps saying so through a Check that %s, and the save is still refused', async (_, checkResponse) => {
      const onApplied = await openThenReload('Accept');
      expect(screen.getByTestId('review-error').textContent).toContain('Someone else changed what you are editing here');
      responses.review = checkResponse;
      fireEvent.click(screen.getByRole('button', { name: /Check/ }));
      await waitFor(() => expect(posts('review')).toHaveLength(1));
      await waitFor(() => expect((screen.getByRole('button', { name: /Check/ }) as HTMLButtonElement).disabled).toBe(false));
      expect(screen.getByTestId('review-error').textContent).toContain('Someone else changed what you are editing here');
      expect(screen.getByRole('button', { name: 'Reload' })).toBeTruthy();
      expect(toast.success).not.toHaveBeenCalled();
      fireEvent.click(screen.getByRole('button', { name: /Save as org config/ }));
      await waitFor(() => expect(posts('apply')).toHaveLength(1));
      expect(posts('apply')[0].body).toMatchObject({ expectedVersion: 7 });
      await waitFor(() => expect(screen.getByTestId('review-error').textContent).toContain('saved by someone else'));
      expect(onApplied).not.toHaveBeenCalled();
    });

    it.each([
      [true, 'Ready to save'],
      [false, 'Valid, but nothing would change'],
    ] as const)('still says a passing Check is valid when nothing conflicts (changed: %s)', async (changed, message) => {
      await openThenReload('Reject');
      expect(screen.queryByTestId('review-error')).toBeNull();
      responses.review = { status: 200, body: { ok: true, issues: [], changed } };
      fireEvent.click(screen.getByRole('button', { name: /Check/ }));
      await waitFor(() => expect(toast.success).toHaveBeenCalledWith(message));
      expect(toast.success).toHaveBeenCalledTimes(1);
      expect(screen.queryByTestId('review-error')).toBeNull();
    });

    /** Holds the next Check (POST review) and/or reload (GET review) until released. */
    function holdRequests() {
      const held: { check?: (body: unknown) => void; reload?: (body: unknown) => void } = {};
      const hold = { check: false, reload: false };
      vi.stubGlobal(
        'fetch',
        vi.fn(async (input: RequestInfo | URL, init?: RequestInit) => {
          const kind = !String(input).endsWith('/review') ? null : init?.method === 'POST' ? 'check' : 'reload';
          if (kind && hold[kind]) {
            hold[kind] = false;
            requests.push({ method: init?.method ?? 'GET', url: String(input), ...(init?.body ? { body: JSON.parse(String(init.body)) } : {}) });
            return json(await new Promise((resolve) => (held[kind] = resolve)));
          }
          return fakeApi(input, init);
        }),
      );
      return { hold, held };
    }

    async function openAccepted() {
      const view = render(<OrgConfigReview draftId="d-1" onApplied={vi.fn()} />);
      await screen.findByText('Company details');
      decide('catalog', 'Accept');
      return view;
    }

    const checkDone = () => waitFor(() => expect((screen.getByRole('button', { name: /Check/ }) as HTMLButtonElement).disabled).toBe(false));
    const PASSED = { ok: true, issues: [], changed: true };

    it('does not call a check ready to save when it lands after a reload found a conflict', async () => {
      const { hold, held } = holdRequests();
      const { rerender } = await openAccepted();
      hold.check = true;
      fireEvent.click(screen.getByRole('button', { name: /Check/ }));
      await waitFor(() => expect(posts('review')).toHaveLength(1));
      review = RELOADED;
      rerender(<OrgConfigReview draftId="d-1" onApplied={vi.fn()} reloadKey={1} />);
      expect((await screen.findByTestId('review-error')).textContent).toContain('Someone else changed what you are editing here');
      held.check!(PASSED);
      await checkDone();
      expect(toast.success).not.toHaveBeenCalled();
      expect(screen.getByTestId('review-error').textContent).toContain('Someone else changed what you are editing here');
    });

    it('does not call a check ready to save when it lands while a reload that finds a conflict is in flight', async () => {
      const { hold, held } = holdRequests();
      const { rerender } = await openAccepted();
      hold.check = true;
      fireEvent.click(screen.getByRole('button', { name: /Check/ }));
      await waitFor(() => expect(posts('review')).toHaveLength(1));
      hold.reload = true;
      rerender(<OrgConfigReview draftId="d-1" onApplied={vi.fn()} reloadKey={1} />);
      await waitFor(() => expect(held.reload).toBeDefined());
      held.check!(PASSED);
      await checkDone();
      expect(toast.success).not.toHaveBeenCalled();
      held.reload!(RELOADED);
      expect((await screen.findByTestId('review-error')).textContent).toContain('Someone else changed what you are editing here');
      expect(toast.success).not.toHaveBeenCalled();
    });

    it('does not call a check started during a reload ready to save, even when the reload finds no conflict', async () => {
      const { hold, held } = holdRequests();
      const { rerender } = await openAccepted();
      hold.reload = true;
      rerender(<OrgConfigReview draftId="d-1" onApplied={vi.fn()} reloadKey={1} />);
      await waitFor(() => expect(held.reload).toBeDefined());
      hold.check = true;
      fireEvent.click(screen.getByRole('button', { name: /Check/ }));
      await waitFor(() => expect(posts('review')).toHaveLength(1));
      held.reload!({ ...PACK_REVIEW, version: 8, packOwned: false });
      await waitFor(() => expect(screen.queryByTestId('pack-owned')).toBeNull());
      expect(screen.queryByTestId('review-error')).toBeNull();
      held.check!(PASSED);
      await checkDone();
      expect(toast.success).not.toHaveBeenCalled();
    });

    it('says a passing check is ready to save again once Reload clears the conflict', async () => {
      const { rerender } = await openAccepted();
      review = RELOADED;
      rerender(<OrgConfigReview draftId="d-1" onApplied={vi.fn()} reloadKey={1} />);
      await screen.findByTestId('review-error');
      fireEvent.click(screen.getByRole('button', { name: 'Reload' }));
      // Reload clears the error at once, but a check sent before the reloaded review lands is dropped: wait for its decisions to start over.
      await within(screen.getByTestId('section-catalog')).findByRole('button', { name: 'Accept', pressed: false });
      expect(screen.queryByTestId('review-error')).toBeNull();
      fireEvent.click(screen.getByRole('button', { name: /Check/ }));
      await waitFor(() => expect(toast.success).toHaveBeenCalledWith('Ready to save'));
    });

    it('saves on the newer version when the changed section was rejected, keeping edits to unchanged sections', async () => {
      const onApplied = await openThenReload('Reject');
      expect(screen.queryByTestId('review-error')).toBeNull();
      fireEvent.click(screen.getByRole('button', { name: /Save as org config/ }));
      await waitFor(() => expect(onApplied).toHaveBeenCalled());
      expect(posts('apply')[0].body).toMatchObject({
        expectedVersion: 9,
        decisions: { catalog: { action: 'reject' }, 'semantic.cubes': { action: 'edit', text: EDITED_CUBES }, knowledge: { action: 'accept' } },
      });
    });
  });

  it('ignores an earlier reload that answers after a later one', async () => {
    let release: (body: unknown) => void = () => {};
    let holdNext = false;
    refuseStaleSaves(() => {
      if (!holdNext) return undefined;
      holdNext = false;
      return new Promise((resolve) => (release = resolve));
    });
    const onApplied = vi.fn();
    const { rerender } = render(<OrgConfigReview draftId="d-1" onApplied={onApplied} />);
    await screen.findByText('Company details');
    for (const s of ['catalog', 'semantic.cubes', 'knowledge']) decide(s, 'Accept');
    const older = { ...PACK_REVIEW, version: 8, details: { ...PACK_REVIEW.details, allowedEmailDomains: ['example.com', 'old.com'] } };
    holdNext = true;
    rerender(<OrgConfigReview draftId="d-1" onApplied={onApplied} reloadKey={1} />);
    await waitFor(() => expect(requests.filter((r) => r.method === 'GET' && r.url.endsWith('/review'))).toHaveLength(2));
    review = { ...PACK_REVIEW, version: 9, packOwned: false, details: { ...PACK_REVIEW.details, allowedEmailDomains: ['example.com', 'new.com'] } };
    rerender(<OrgConfigReview draftId="d-1" onApplied={onApplied} reloadKey={2} />);
    await waitFor(() => expect(field('Allowed email domains')).toBe('example.com, new.com'));
    release(older);
    await new Promise((resolve) => setTimeout(resolve, 0));
    await new Promise((resolve) => setTimeout(resolve, 0));
    expect(screen.queryByTestId('pack-owned')).toBeNull();
    expect(field('Allowed email domains')).toBe('example.com, new.com');
    fireEvent.click(screen.getByRole('button', { name: /Save as org config/ }));
    await waitFor(() => expect(onApplied).toHaveBeenCalled());
    expect(posts('apply')[0].body).toMatchObject({ expectedVersion: 9, details: { allowedEmailDomains: ['example.com', 'new.com'] } });
  });

  it('saves only once every section has a decision, sending accepts, edits, rejects and the details', async () => {
    const onApplied = vi.fn();
    render(<OrgConfigReview draftId="d-1" onApplied={onApplied} />);
    await screen.findByText('Company details');
    const save = screen.getByRole('button', { name: /Save as org config/ }) as HTMLButtonElement;
    expect(save.disabled).toBe(true);
    expect(screen.getByText('3 section(s) still need a decision')).toBeTruthy();

    decide('catalog', 'Accept');
    decide('semantic.cubes', 'Edit');
    fireEvent.change(screen.getByLabelText('Edited semantic.yaml: cubes'), { target: { value: EDITED_CUBES } });
    decide('knowledge', 'Reject');
    fireEvent.change(screen.getByLabelText('Allowed email domains'), { target: { value: 'example.com, acme.com' } });
    fireEvent.change(screen.getByLabelText('Email header (optional)'), { target: { value: '' } });
    expect(save.disabled).toBe(false);
    fireEvent.click(save);

    await waitFor(() => expect(onApplied).toHaveBeenCalled());
    expect(toast.success).toHaveBeenCalledWith('Saved as org config version 8');
    expect(posts('apply')[0].body).toEqual({
      expectedVersion: 7,
      decisions: {
        catalog: { action: 'accept' },
        'semantic.cubes': { action: 'edit', text: EDITED_CUBES },
        knowledge: { action: 'reject' },
      },
      // An emptied optional field is left out, so its schema default applies.
      details: { displayName: 'Example Co', allowedEmailDomains: ['example.com', 'acme.com'], providers: [{ type: 'trusted-header' }] },
    });
  });

  it('keeps Save off for a consumer email domain until the admin confirms admitting everyone on it', async () => {
    render(<OrgConfigReview draftId="d-1" onApplied={vi.fn()} />);
    await screen.findByText('Company details');
    for (const s of ['catalog', 'semantic.cubes', 'knowledge']) decide(s, 'Accept');
    fireEvent.change(screen.getByLabelText('Allowed email domains'), { target: { value: 'example.com, Gmail.com' } });
    expect(screen.getByText(/gmail\.com is a consumer email domain/)).toBeTruthy();
    expect(screen.getByRole('button', { name: /Save as org config/ })).toHaveProperty('disabled', true);
  });

  it('sends allowConsumerDomain once the consumer-domain box is ticked', async () => {
    const onApplied = vi.fn();
    render(<OrgConfigReview draftId="d-1" onApplied={onApplied} />);
    await screen.findByText('Company details');
    for (const s of ['catalog', 'semantic.cubes', 'knowledge']) decide(s, 'Accept');
    fireEvent.change(screen.getByLabelText('Allowed email domains'), { target: { value: 'example.com, gmail.com' } });
    fireEvent.click(screen.getByLabelText('Allow anyone with an address on gmail.com to sign in'));
    fireEvent.click(screen.getByRole('button', { name: /Save as org config/ }));
    await waitFor(() => expect(onApplied).toHaveBeenCalled());
    expect(posts('apply')[0].body).toMatchObject({ allowConsumerDomain: true, details: { allowedEmailDomains: ['example.com', 'gmail.com'] } });
  });

  it('reviews the drafted starter questions as a YAML list beside the current ones, and posts the decision', async () => {
    review = { ...PACK_REVIEW, sections: [CATALOG, STARTERS, CUBES, KNOWLEDGE] };
    responses.review = {
      status: 200,
      body: { ok: false, issues: [{ section: 'org.starterQuestions', file: 'org.yaml', path: 'org.starterQuestions', line: 1, message: 'Too big: expected array to have <=8 items' }] },
    };
    const onApplied = vi.fn();
    render(<OrgConfigReview draftId="d-1" onApplied={onApplied} />);
    const section = await screen.findByTestId('section-org.starterQuestions');
    expect(within(section).getByText('org.yaml: starterQuestions')).toBeTruthy();
    expect(within(section).getByText('1 guessed, confirm')).toBeTruthy();
    expect(within(section).getByText(/What was revenue last month\?/)).toBeTruthy();
    expect(within(section).getByText('- Own question?')).toBeTruthy();

    decide('org.starterQuestions', 'Edit');
    const editor = screen.getByLabelText('Edited org.yaml: starterQuestions') as HTMLTextAreaElement;
    expect(editor.value).toBe(STARTERS.draft);
    const nine = Array.from({ length: 9 }, (_, i) => `- Question ${i + 1}?`).join('\n') + '\n';
    fireEvent.change(editor, { target: { value: nine } });
    fireEvent.click(screen.getByRole('button', { name: /Check/ }));
    expect((await screen.findByTestId('issues-org.starterQuestions')).textContent).toBe('line 1, org.starterQuestions: Too big: expected array to have <=8 items');
    expect((posts('review')[0].body as { decisions: unknown }).decisions).toEqual({ 'org.starterQuestions': { action: 'edit', text: nine } });

    for (const id of ['catalog', 'org.starterQuestions', 'semantic.cubes', 'knowledge']) decide(id, 'Accept');
    fireEvent.click(screen.getByRole('button', { name: /Save as org config/ }));
    await waitFor(() => expect(onApplied).toHaveBeenCalled());
    expect((posts('apply')[0].body as { decisions: Record<string, unknown> }).decisions['org.starterQuestions']).toEqual({ action: 'accept' });
  });

  it('checks without saving and shows each issue on its section or the details', async () => {
    responses.review = {
      status: 200,
      body: {
        ok: false,
        issues: [
          { section: 'semantic.cubes', file: 'semantic.yaml', path: 'cubes[0].name', line: 2, message: 'Must be a fully qualified name' },
          { section: 'details', file: 'org.yaml', path: '', message: 'Your email (admin@acme.com) is not on the allowed domains (other.com)' },
          { section: 'config', file: 'semantic.yaml', path: 'metrics[0].cube', message: 'Unknown cube' },
        ],
      },
    };
    render(<OrgConfigReview draftId="d-1" onApplied={vi.fn()} />);
    await screen.findByText('Company details');
    fireEvent.click(screen.getByRole('button', { name: /Check/ }));
    await screen.findByTestId('issues-semantic.cubes');
    expect(screen.getByTestId('issues-semantic.cubes').textContent).toBe('line 2, cubes[0].name: Must be a fully qualified name');
    expect(screen.getByTestId('issues-details').textContent).toContain('is not on the allowed domains');
    expect(screen.getByTestId('issues-config').textContent).toBe('metrics[0].cube: Unknown cube');
    expect(posts('review')).toHaveLength(1);
    expect(posts('apply')).toHaveLength(0);
  });

  it('refuses a save the server refuses, and offers a reload when someone saved meanwhile', async () => {
    responses.apply = { status: 409, body: { error: 'The org config was saved by someone else since you opened this review. Reload to see their changes.' } };
    const onApplied = vi.fn();
    render(<OrgConfigReview draftId="d-1" onApplied={onApplied} />);
    await screen.findByText('Company details');
    for (const id of ['catalog', 'semantic.cubes', 'knowledge']) decide(id, 'Accept');
    fireEvent.click(screen.getByRole('button', { name: /Save as org config/ }));
    await screen.findByTestId('review-error');
    expect(screen.getByTestId('review-error').textContent).toContain('saved by someone else');
    expect(onApplied).not.toHaveBeenCalled();

    review = { ...PACK_REVIEW, version: 8 };
    fireEvent.click(screen.getByRole('button', { name: 'Reload' }));
    // Decisions start over against the reloaded config, once it lands; Reload clears the error at once.
    await waitFor(() => expect((screen.getByRole('button', { name: /Save as org config/ }) as HTMLButtonElement).disabled).toBe(true));
    expect(requests.filter((r) => r.method === 'GET' && r.url.endsWith('/review'))).toHaveLength(2);
    expect(screen.queryByTestId('review-error')).toBeNull();
  });

  it('with nothing stored, writes a first version and adds a sign-in method referencing an org secret', async () => {
    review = EMPTY_REVIEW;
    render(<OrgConfigReview draftId="d-1" onApplied={vi.fn()} />);
    await screen.findByText(/Nothing is saved yet/);
    expect(screen.queryByTestId('pack-owned')).toBeNull();
    fireEvent.change(screen.getByLabelText('Company name'), { target: { value: 'Acme' } });
    fireEvent.click(screen.getByRole('button', { name: /Add sign-in method/ }));
    fireEvent.change(screen.getByLabelText('Client ID'), { target: { value: 'acme-client' } });
    await screen.findByRole('option', { name: 'secret:google' });
    fireEvent.change(screen.getByLabelText('Client secret'), { target: { value: 'secret:google' } });
    decide('knowledge', 'Accept');
    fireEvent.click(screen.getByRole('button', { name: /Save as org config/ }));

    await waitFor(() => expect(posts('apply')).toHaveLength(1));
    expect(posts('apply')[0].body).toEqual({
      expectedVersion: null,
      decisions: { knowledge: { action: 'accept' } },
      details: {
        displayName: 'Acme',
        allowedEmailDomains: ['acme.com'],
        providers: [{ type: 'google', clientId: 'acme-client', clientSecretRef: 'secret:google' }],
      },
    });
  });

  it('keeps a sign-in method the form does not edit as configured', async () => {
    review = { ...EMPTY_REVIEW, details: { ...EMPTY_REVIEW.details, providers: [{ type: 'email-link', from: 'a@acme.com', serverRef: 'secret:smtp' }] } };
    render(<OrgConfigReview draftId="d-1" onApplied={vi.fn()} />);
    await screen.findByText('email-link (kept as configured)');
    decide('knowledge', 'Accept');
    fireEvent.click(screen.getByRole('button', { name: /Save as org config/ }));
    await waitFor(() => expect(posts('apply')).toHaveLength(1));
    expect((posts('apply')[0].body as { details: { providers: unknown[] } }).details.providers).toEqual([
      { type: 'email-link', from: 'a@acme.com', serverRef: 'secret:smtp' },
    ]);
  });

  it('shows why the review could not be loaded', async () => {
    vi.stubGlobal('fetch', vi.fn(async (input: RequestInfo | URL) =>
      String(input).endsWith('/review') ? json({ error: 'This draft is applied; only a ready draft can be reviewed.' }, 409) : json({ secrets: [] }),
    ));
    render(<OrgConfigReview draftId="d-1" onApplied={vi.fn()} />);
    await screen.findByText('This draft is applied; only a ready draft can be reviewed.');
  });
});
