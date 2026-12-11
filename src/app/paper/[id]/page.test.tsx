// @vitest-environment jsdom
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { act, cleanup, render, screen, waitFor } from '@testing-library/react';
import * as Y from 'yjs';
import type { Editor } from '@tiptap/react';
import type { PaperDetail } from '@/lib/paper/types';
import { docFromUpdate, fragmentOf, insertBlocks, jsonToUpdate, updateSanitizer } from '@/lib/paper/ydoc';
import { slashItems } from '@/components/paper/SlashMenu';

/**
 * The page with the real editor and provider: when it replaces the provider
 * (edit access back on a tab that got the public view, or another viewer),
 * the editor is rebuilt on the new document, so what is typed is sent.
 */

const PAPER_ID = '11111111-1111-4111-8111-111111111111';
const USER_A = '22222222-2222-4222-8222-222222222222';

const nav = vi.hoisted(() => ({ search: new URLSearchParams() }));
vi.mock('next/navigation', () => ({ useParams: () => ({ id: PAPER_ID }), useRouter: () => ({ push: vi.fn() }), useSearchParams: () => nav.search }));
vi.mock('@/hooks/useAuth', () => ({ useAuth: () => ({ user: { email: 'a@acme.com', name: 'A' } }) }));
vi.mock('@/components/layout/AppShell', () => ({ AppShell: ({ children }: { children: React.ReactNode }) => <>{children}</> }));
const header = vi.hoisted(() => ({ props: null as null | { status: string; pending: boolean } }));
vi.mock('@/components/paper/PaperHeader', () => ({
  PaperHeader: (props: { status: string; pending: boolean }) => {
    header.props = props;
    return null;
  },
}));
const commentsPanel = vi.hoisted(() => ({ props: null as null | { activeThreadId: string | null } }));
vi.mock('@/components/paper/PaperCommentsPanel', () => ({
  PaperCommentsPanel: (props: { activeThreadId: string | null }) => {
    commentsPanel.props = props;
    return null;
  },
}));
vi.mock('@/components/paper/PaperChatSidebar', () => ({ PaperChatSidebar: () => null }));
vi.mock('@/components/paper/PaperShareDialog', () => ({ PaperShareDialog: () => null }));
vi.mock('@/components/paper/PaperVersionHistory', () => ({ PaperVersionHistory: () => null }));
vi.mock('@/components/paper/InsertFromDialog', () => ({ InsertFromDialog: () => null }));
vi.mock('@/components/paper/PaperCommentMargin', () => ({ PaperCommentMargin: () => null }));

const { default: PaperPage } = await import('./page');

const PAPER: PaperDetail = {
  id: PAPER_ID,
  title: 'Q3',
  icon: null,
  session_id: null as unknown as string,
  view_access: 'public',
  edit_access: 'private',
  owner: { id: USER_A, email: 'a@acme.com' },
  is_owner: false,
  updated_at: '',
  created_at: '',
  excerpt: '',
  labels: [],
  role: 'viewer',
  can_edit: false,
  can_comment: false,
  can_run: false,
  viewer_id: null,
};
const EDITOR_VIEW: PaperDetail = { ...PAPER, role: 'owner', is_owner: true, can_edit: true, can_comment: true, can_run: true, viewer_id: USER_A };

const stored = jsonToUpdate({ type: 'doc', content: [{ type: 'paragraph', attrs: { id: 'p1' }, content: [{ type: 'text', text: 'Revenue' }] }] });
const b64 = (u: Uint8Array) => Buffer.from(u).toString('base64');

let detail: PaperDetail;
let streams: Array<{ push(event: Record<string, unknown>): void }> = [];
let syncBodies: Uint8Array[] = [];
let paperReplies: Response[] = [];
let syncReplies: Response[] = [];

function fakeStream(signal: AbortSignal | undefined): Response {
  let controller!: ReadableStreamDefaultController<Uint8Array>;
  const body = new ReadableStream<Uint8Array>({ start: (c) => void (controller = c) });
  signal?.addEventListener('abort', () => controller.error(new DOMException('aborted', 'AbortError')));
  streams.push({ push: (event) => controller.enqueue(new TextEncoder().encode(JSON.stringify(event) + '\n')) });
  return new Response(body);
}

beforeEach(() => {
  // jsdom has no layout; the bubble menu measures the selection.
  Range.prototype.getClientRects ??= () => [] as unknown as DOMRectList;
  Range.prototype.getBoundingClientRect ??= () => new DOMRect();
  streams = [];
  syncBodies = [];
  paperReplies = [];
  syncReplies = [];
  localStorage.clear();
  header.props = null;
  commentsPanel.props = null;
  nav.search = new URLSearchParams();
  vi.stubGlobal(
    'fetch',
    vi.fn(async (url: string, init?: RequestInit) => {
      if (url.endsWith('/stream')) return fakeStream(init?.signal ?? undefined);
      if (url.includes('/sync')) {
        const reply = syncReplies.shift();
        if (reply) return reply;
        syncBodies.push(init!.body as Uint8Array);
        return Response.json({ seq: syncBodies.length + 1 });
      }
      if (url.endsWith('/comments')) return Response.json({ comments: [] });
      if (url === '/api/papers/' + PAPER_ID) return paperReplies.shift() ?? Response.json(detail);
      return Response.json({ ok: true });
    }),
  );
});
afterEach(() => {
  cleanup();
  vi.unstubAllGlobals();
});

const editorOf = () => (document.querySelector('.ProseMirror') as (HTMLElement & { editor?: Editor }) | null)?.editor ?? null;
/** The SQL blocks' composers. */
const composers = () => document.querySelectorAll('textarea[placeholder="SELECT …"]');

async function afterFocusFrame() {
  await act(async () => {
    await new Promise<void>((resolve) => window.requestAnimationFrame(() => window.setTimeout(resolve, 50)));
  });
}

/** The text the server holds after every POST. */
const serverText = () => {
  const doc = docFromUpdate(stored);
  for (const body of syncBodies) Y.applyUpdate(doc, body);
  return fragmentOf(doc).toDOM().textContent;
};

/** Opened with the public view, then the page re-reads the paper as its editor (a meta nudge). */
async function openPublicThenEdit(first: PaperDetail) {
  detail = first;
  render(<PaperPage />);
  await waitFor(() => expect(streams).toHaveLength(1));
  await act(async () => {
    streams[0].push({ type: 'state', update: b64(updateSanitizer(stored, { publicView: true }).state()), seq: 1, view: 'public' });
    streams[0].push({ type: 'connected', canEdit: false });
  });
  await waitFor(() => expect(editorOf()).not.toBeNull());
  const before = editorOf()!;
  expect(before.isEditable).toBe(false);

  detail = EDITOR_VIEW;
  await act(async () => streams[0].push({ type: 'meta' }));
  await waitFor(() => expect(streams.length).toBeGreaterThanOrEqual(2));
  await act(async () => {
    streams.at(-1)!.push({ type: 'state', update: b64(stored), seq: 1 });
    streams.at(-1)!.push({ type: 'connected', canEdit: true });
  });
  await waitFor(() => expect(editorOf()?.isEditable).toBe(true));
  return before;
}

describe('PaperPage', () => {
  it.each([
    ['edit access comes back to the same viewer (reset)', { ...PAPER, viewer_id: USER_A }],
    ['the viewer changes (signed in elsewhere)', PAPER],
  ])('rebuilds the editor on the new provider when %s, so what is typed is sent', async (_name, first) => {
    const before = await openPublicThenEdit(first);
    const after = editorOf()!;
    expect(after).not.toBe(before);
    expect(after.getText()).toContain('Revenue');

    act(() => {
      // At the end of the paragraph, as typing would (focus() scrolls, which jsdom can't).
      after.commands.insertContentAt(after.state.doc.content.size - 1, ' up 12%');
    });
    await waitFor(() => expect(serverText()).toContain('Revenue up 12%'));
    await waitFor(() => expect(header.props).toMatchObject({ status: 'synced', pending: false }));
  });

  it("sends the cursor after a stream's reset for the same viewer, though the new provider was built from the earlier read", async () => {
    // Signed in to another org (public view), then switched to the paper's: the same viewer id.
    detail = { ...PAPER, viewer_id: USER_A };
    render(<PaperPage />);
    await waitFor(() => expect(streams).toHaveLength(1));
    await act(async () => {
      streams[0].push({ type: 'state', update: b64(updateSanitizer(stored, { publicView: true }).state()), seq: 1, view: 'public' });
      streams[0].push({ type: 'connected', canEdit: false });
    });
    await waitFor(() => expect(editorOf()).not.toBeNull());

    detail = EDITOR_VIEW;
    // A reconnect says edit access is back: 'reset', then the page re-reads the paper.
    await act(async () => streams[0].push({ type: 'connected', canEdit: true }));
    await waitFor(() => expect(streams.length).toBeGreaterThanOrEqual(2));
    await act(async () => {
      streams.at(-1)!.push({ type: 'state', update: b64(stored), seq: 1 });
      streams.at(-1)!.push({ type: 'connected', canEdit: true });
    });
    await waitFor(() => expect(editorOf()?.isEditable).toBe(true));
    const awarenessPosts = () => vi.mocked(fetch).mock.calls.filter(([url]) => String(url).endsWith('/awareness')).length;
    await waitFor(() => expect(awarenessPosts()).toBeGreaterThan(0));
  });

  it('shows Comment on a selection to a viewer who may comment, though a read-only editor never has focus', async () => {
    detail = { ...PAPER, viewer_id: USER_A, can_comment: true };
    render(<PaperPage />);
    await waitFor(() => expect(streams).toHaveLength(1));
    await act(async () => {
      streams[0].push({ type: 'state', update: b64(stored), seq: 1 });
      streams[0].push({ type: 'connected', canEdit: false });
    });
    await waitFor(() => expect(editorOf()).not.toBeNull());
    const editor = editorOf()!;
    expect(editor.isEditable).toBe(false);

    // The reader drags over "Revenue": the page's selection is in the editor, which ProseMirror follows.
    const text = editor.view.dom.querySelector('p')!.firstChild!;
    act(() => {
      document.getSelection()!.setBaseAndExtent(text, 0, text, 7);
      editor.commands.setTextSelection({ from: 1, to: 8 });
    });
    expect(editor.isFocused).toBe(false);
    await waitFor(() => expect(screen.getByRole('button', { name: 'Comment' })).toBeTruthy(), { timeout: 3000 });

    act(() => document.getSelection()!.removeAllRanges());
    await waitFor(() => expect(screen.queryByRole('button', { name: 'Comment' })).toBeNull());
    expect(editor.state.selection.from).toBe(1);
    expect(editor.state.selection.to).toBe(8);

    // The editor still has this range, so only the page selection changes back.
    act(() => document.getSelection()!.setBaseAndExtent(text, 0, text, 7));
    await waitFor(() => expect(screen.getByRole('button', { name: 'Comment' })).toBeTruthy(), { timeout: 3000 });
  });

  it('does not show Comment to a public reader who cannot comment', async () => {
    detail = PAPER;
    render(<PaperPage />);
    await waitFor(() => expect(streams).toHaveLength(1));
    await act(async () => {
      streams[0].push({ type: 'state', update: b64(updateSanitizer(stored, { publicView: true }).state()), seq: 1, view: 'public' });
      streams[0].push({ type: 'connected', canEdit: false });
    });
    await waitFor(() => expect(editorOf()).not.toBeNull());
    const editor = editorOf()!;
    const text = editor.view.dom.querySelector('p')!.firstChild!;
    act(() => {
      document.getSelection()!.setBaseAndExtent(text, 0, text, 7);
      editor.commands.setTextSelection({ from: 1, to: 8 });
    });

    // This is longer than BubbleMenu's 250 ms update delay; the test above proves this selection otherwise opens it.
    await act(async () => { await new Promise<void>((resolve) => window.setTimeout(resolve, 400)); });
    expect(screen.queryByRole('button', { name: 'Comment' })).toBeNull();
  });

  it("keeps the keyboard where it is when another editor's SQL block arrives, and focuses the composer of one inserted here", async () => {
    detail = EDITOR_VIEW;
    render(<PaperPage />);
    await waitFor(() => expect(streams).toHaveLength(1));
    await act(async () => {
      streams[0].push({ type: 'state', update: b64(stored), seq: 1 });
      streams[0].push({ type: 'connected', canEdit: true });
    });
    await waitFor(() => expect(editorOf()?.isEditable).toBe(true));

    const editor = editorOf()!;
    act(() => editor.view.dom.focus());
    expect(editor.isFocused).toBe(true);
    expect(document.activeElement).toBe(editor.view.dom);

    const other = docFromUpdate(stored);
    const before = Y.encodeStateVector(other);
    insertBlocks(other, [{ type: 'dataBlock', attrs: { kind: 'table', payload: null } }]);
    await act(async () => streams[0].push({ type: 'update', update: b64(Y.encodeStateAsUpdate(other, before)), clientId: 'other-tab' }));
    await waitFor(() => expect(composers()).toHaveLength(1));
    await afterFocusFrame();
    expect(document.activeElement).toBe(editor.view.dom);

    const firstComposer = composers()[0];
    const sqlBlock = slashItems({ uploadImage: vi.fn(), askQuery: vi.fn(), insertFrom: vi.fn() }).find((item) => item.title === 'SQL block')!;
    act(() => sqlBlock.run(editor, { from: 8, to: 8 }));
    await waitFor(() => expect(composers()).toHaveLength(2));
    const newComposer = [...composers()].find((composer) => composer !== firstComposer);
    expect(newComposer).toBeDefined();
    await afterFocusFrame();
    expect(document.activeElement).toBe(newComposer);
  });

  it("shows the editor, not the skeleton, when a closed tab's restored edit is refused before the stream connects", async () => {
    // What a closed tab left unsent, stored as the provider stores it (one key per user and tab).
    const closed = docFromUpdate(stored);
    const before = Y.encodeStateVector(closed);
    fragmentOf(closed).insert(1, [new Y.XmlElement('paragraph')]);
    localStorage.setItem(`paper-unsent:${USER_A}:${PAPER_ID}:closed-tab`, JSON.stringify([b64(Y.encodeStateAsUpdate(closed, before))]));
    syncReplies.push(Response.json({ error: 'Refused: colspan must be a whole number from 1 to 1000' }, { status: 400 }));

    detail = EDITOR_VIEW;
    const { container } = render(<PaperPage />);
    await waitFor(() => expect(header.props).toMatchObject({ status: 'failed' }));
    await waitFor(() => expect(streams).toHaveLength(1));
    await act(async () => {
      streams[0].push({ type: 'state', update: b64(stored), seq: 1 });
      streams[0].push({ type: 'connected', canEdit: true });
    });
    await waitFor(() => expect(editorOf()?.getText()).toContain('Revenue'));
    expect(container.querySelector('[aria-busy]')).toBeNull();
    expect(document.querySelector('.ProseMirror')!.closest('.hidden')).toBeNull();
  });

  // Autolink reads a remote change as typing: on first open, a word like main.py ending the first block was linked, and stored.
  it("links nothing on open, though the paper's text ends in a word autolink would link", async () => {
    const withFile = jsonToUpdate({
      type: 'doc',
      content: [
        { type: 'paragraph', attrs: { id: 'p1' }, content: [{ type: 'text', text: 'Run main.py' }] },
        { type: 'paragraph', attrs: { id: 'p2' }, content: [{ type: 'text', text: 'Next' }] },
      ],
    });
    detail = EDITOR_VIEW;
    render(<PaperPage />);
    await waitFor(() => expect(streams).toHaveLength(1));
    await act(async () => {
      streams[0].push({ type: 'state', update: b64(withFile), seq: 1 });
      streams[0].push({ type: 'connected', canEdit: true });
    });
    await waitFor(() => expect(editorOf()?.getText()).toContain('main.py'));
    await act(() => new Promise((resolve) => setTimeout(resolve, 100)));
    expect(JSON.stringify(editorOf()!.getJSON())).not.toContain('"link"');
    const doc = docFromUpdate(withFile);
    for (const body of syncBodies) Y.applyUpdate(doc, body);
    expect(JSON.stringify(fragmentOf(doc).toJSON())).not.toContain('link');
  });

  it.each([
    ['an empty table', [{ type: 'table', content: [{ type: 'tableRow', content: [{ type: 'tableCell', content: [{ type: 'paragraph' }] }] }] }, { type: 'paragraph' }], false],
    ['an empty list', [{ type: 'bulletList', content: [{ type: 'listItem', content: [{ type: 'paragraph' }] }] }, { type: 'paragraph' }], false],
    ['nothing', [{ type: 'paragraph' }], true],
  ])('decides the starter row, whose templates replace the paper, for a paper holding %s', async (_name, content, shown) => {
    detail = EDITOR_VIEW;
    render(<PaperPage />);
    await waitFor(() => expect(streams).toHaveLength(1));
    await act(async () => {
      streams[0].push({ type: 'state', update: b64(jsonToUpdate({ type: 'doc', content })), seq: 1 });
      streams[0].push({ type: 'connected', canEdit: true });
    });
    await waitFor(() => expect(editorOf()?.isEditable).toBe(true));
    await act(async () => {});
    expect(!!screen.queryByText('From a chat or dashboard')).toBe(shown);
  });

  it('adds a pasted or picked image after the selection its upload ends on, not over it', async () => {
    detail = EDITOR_VIEW;
    render(<PaperPage />);
    await waitFor(() => expect(streams).toHaveLength(1));
    await act(async () => {
      streams[0].push({ type: 'state', update: b64(stored), seq: 1 });
      streams[0].push({ type: 'connected', canEdit: true });
    });
    await waitFor(() => expect(editorOf()?.isEditable).toBe(true));
    const editor = editorOf()!;
    act(() => void editor.commands.setTextSelection({ from: 1, to: 8 }));
    const input = document.querySelector('input[type="file"]') as HTMLInputElement;
    const file = new File([new Uint8Array([137, 80, 78, 71])], 'chart.png', { type: 'image/png' });
    Object.defineProperty(input, 'files', { value: [file], configurable: true });
    await act(async () => input.dispatchEvent(new Event('change', { bubbles: true })));
    await waitFor(() => expect(JSON.stringify(editor.getJSON())).toContain('"image"'));
    expect(editor.getText()).toContain('Revenue');
  });

  it("opens a notification's thread when its link is followed while the paper is open", async () => {
    detail = EDITOR_VIEW;
    const { rerender } = render(<PaperPage />);
    await waitFor(() => expect(streams).toHaveLength(1));
    await act(async () => {
      streams[0].push({ type: 'state', update: b64(stored), seq: 1 });
      streams[0].push({ type: 'connected', canEdit: true });
    });
    await waitFor(() => expect(editorOf()).not.toBeNull());
    expect(commentsPanel.props).toBeNull();

    // The bell's router.push to the same paper: only the query changes, the page stays mounted.
    nav.search = new URLSearchParams('thread=t1&comment=c2');
    rerender(<PaperPage />);
    await waitFor(() => expect(commentsPanel.props).toMatchObject({ activeThreadId: 't1' }));
  });

  it('keeps an open paper on screen when a re-read fails, and leaves it on a 404', async () => {
    detail = EDITOR_VIEW;
    const { container } = render(<PaperPage />);
    await waitFor(() => expect(streams).toHaveLength(1));
    await act(async () => {
      streams[0].push({ type: 'state', update: b64(stored), seq: 1 });
      streams[0].push({ type: 'connected', canEdit: true });
    });
    await waitFor(() => expect(editorOf()).not.toBeNull());

    paperReplies.push(new Response(null, { status: 503 }));
    await act(async () => streams[0].push({ type: 'meta' }));
    await waitFor(() => expect(paperReplies).toHaveLength(0));
    await act(async () => {});
    expect(container.textContent).not.toContain('Could not load the paper');
    expect(editorOf()).not.toBeNull();

    paperReplies.push(new Response(null, { status: 404 }));
    await act(async () => streams[0].push({ type: 'meta' }));
    await waitFor(() => expect(container.textContent).toContain('isn’t shared with you'));
  });
});
