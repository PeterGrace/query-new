import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import * as Y from 'yjs';
import { PaperSyncProvider } from './provider';
import { docFromUpdate, fragmentOf, jsonToUpdate, updateSanitizer } from './ydoc';

const PAPER_ID = '11111111-1111-4111-8111-111111111111';
const USER_A = '22222222-2222-4222-8222-222222222222';
const USER_B = '33333333-3333-4333-8333-333333333333';

/** One open /stream response the test writes events into. */
interface FakeStream {
  push(event: Record<string, unknown>): void;
  /** The server ends the response (a deploy, maxDuration). */
  end(): void;
}

let streams: FakeStream[] = [];
/** Replies for /stream before it opens a FakeStream, and for /sync; a 200 when none is queued. */
let streamReplies: Response[] = [];
let syncReplies: Response[] = [];
let syncBodies: Uint8Array[] = [];
let awarenessPosts = 0;

function fakeStream(signal: AbortSignal | undefined): Response {
  let controller!: ReadableStreamDefaultController<Uint8Array>;
  const body = new ReadableStream<Uint8Array>({ start: (c) => void (controller = c) });
  signal?.addEventListener('abort', () => controller.error(new DOMException('aborted', 'AbortError')));
  streams.push({ push: (event) => controller.enqueue(new TextEncoder().encode(`${JSON.stringify(event)}\n`)), end: () => controller.close() });
  return new Response(body);
}

const emptyState = Buffer.from(Y.encodeStateAsUpdate(new Y.Doc())).toString('base64');

/** Server state then 'connected', as the stream opens. */
async function connect(stream: FakeStream, canEdit = true) {
  stream.push({ type: 'state', update: emptyState, seq: 0 });
  stream.push({ type: 'connected', canEdit });
  await vi.advanceTimersByTimeAsync(0);
}

/** What the server would hold after every POSTed update. */
function serverText(): string {
  const doc = new Y.Doc();
  for (const body of syncBodies) Y.applyUpdate(doc, body);
  return doc.getText('t').toString();
}

beforeEach(() => {
  vi.useFakeTimers({ toFake: ['setTimeout', 'clearTimeout', 'setInterval', 'clearInterval'] });
  streams = [];
  streamReplies = [];
  syncReplies = [];
  syncBodies = [];
  awarenessPosts = 0;
  vi.stubGlobal('window', { addEventListener: vi.fn(), removeEventListener: vi.fn() });
  vi.stubGlobal(
    'fetch',
    vi.fn(async (url: string, init?: RequestInit) => {
      if (url.endsWith('/stream')) return streamReplies.shift() ?? fakeStream(init?.signal ?? undefined);
      if (url.includes('/sync')) {
        syncBodies.push(init!.body as Uint8Array);
        const reply = syncReplies.shift() ?? Response.json({ seq: 1 });
        if (!reply.ok) syncBodies.pop();
        return reply;
      }
      awarenessPosts++;
      return Response.json({ ok: true });
    }),
  );
});

afterEach(() => {
  vi.useRealTimers();
  vi.unstubAllGlobals();
});

/** Sync POSTs made, answered or not. */
const syncCalls = () => vi.mocked(fetch).mock.calls.filter(([url]) => String(url).includes('/sync')).length;

/** The pagehide listener the last provider registered. */
function pageHideOf(): () => void {
  return vi.mocked(window.addEventListener).mock.calls.filter(([type]) => type === 'pagehide').at(-1)![1] as () => void;
}

/** A Map-backed localStorage (tests run with Node's own turned off). */
function fakeStorage(): Storage {
  const items = new Map<string, string>();
  return {
    get length() {
      return items.size;
    },
    key: (i) => [...items.keys()][i] ?? null,
    getItem: (key) => items.get(key) ?? null,
    setItem: (key, value) => void items.set(key, String(value)),
    removeItem: (key) => void items.delete(key),
    clear: () => items.clear(),
  };
}

/** The text of what the provider still holds unsent. */
function keptText(provider: PaperSyncProvider): string {
  const doc = new Y.Doc();
  for (const update of (provider as unknown as { outbox: Uint8Array[] }).outbox) Y.applyUpdate(doc, update);
  return doc.getText('t').toString();
}

function track(provider: PaperSyncProvider) {
  const seen = { meta: 0, pending: false };
  provider.on('meta', () => seen.meta++);
  provider.on('pending', (p) => (seen.pending = p));
  return seen;
}

describe('PaperSyncProvider', () => {
  it('keeps the edits a 403 refused, and later ones, until edit access is back', async () => {
    const provider = new PaperSyncProvider(PAPER_ID, { canEdit: true, canComment: true, userId: USER_A });
    await connect(streams[0]);
    const seen = track(provider);
    syncReplies.push(new Response(null, { status: 403 }));
    provider.doc.getText('t').insert(0, 'hello');
    await vi.advanceTimersByTimeAsync(50);
    expect(provider.status).toBe('readonly');
    expect(provider.canEdit).toBe(false);
    expect(seen.meta).toBe(1);
    expect(seen.pending).toBe(true);

    // Typed before the editor turned read-only: kept, not sent.
    provider.doc.getText('t').insert(5, ' world');
    await vi.advanceTimersByTimeAsync(30_000);
    expect(vi.mocked(fetch).mock.calls.filter(([url]) => String(url).includes('/sync'))).toHaveLength(1);
    expect(provider.status).toBe('readonly');

    // Access back: it reconnects, and reconciling with the state sends all of it.
    streams[0].push({ type: 'access', canEdit: true });
    await vi.advanceTimersByTimeAsync(0);
    expect(streams).toHaveLength(2);
    await connect(streams[1]);
    await vi.advanceTimersByTimeAsync(50);
    expect(serverText()).toBe('hello world');
    expect(provider.status).toBe('synced');
    expect(seen.pending).toBe(false);
    provider.destroy();
  });

  it("follows the stream's access event, keeping what's typed after it", async () => {
    const provider = new PaperSyncProvider(PAPER_ID, { canEdit: true, canComment: true, userId: USER_A });
    await connect(streams[0]);
    const seen = track(provider);
    streams[0].push({ type: 'access', canEdit: false });
    await vi.advanceTimersByTimeAsync(0);
    expect(provider.canEdit).toBe(false);
    expect(seen.meta).toBe(1);
    // Nothing unsent: still synced, the page shows "View only".
    expect(provider.status).toBe('synced');
    provider.doc.getText('t').insert(0, 'late');
    await vi.advanceTimersByTimeAsync(1000);
    expect(provider.status).toBe('readonly');
    expect(syncBodies).toHaveLength(0);
    provider.destroy();
  });

  it("drops a viewer's local changes without a status", async () => {
    const provider = new PaperSyncProvider(PAPER_ID, { canEdit: false, canComment: true, userId: USER_A });
    await connect(streams[0], false);
    provider.doc.getText('t').insert(0, 'id');
    await vi.advanceTimersByTimeAsync(1000);
    expect(provider.status).toBe('synced');
    expect(syncBodies).toHaveLength(0);
    provider.destroy();
  });

  it('retries a 429 after its Retry-After instead of giving up', async () => {
    const provider = new PaperSyncProvider(PAPER_ID, { canEdit: true, canComment: true, userId: USER_A });
    await connect(streams[0]);
    syncReplies.push(new Response(null, { status: 429, headers: { 'Retry-After': '5' } }));
    provider.doc.getText('t').insert(0, 'burst');
    await vi.advanceTimersByTimeAsync(50);
    expect(provider.status).toBe('synced');
    await vi.advanceTimersByTimeAsync(4000);
    expect(syncBodies).toHaveLength(0);
    await vi.advanceTimersByTimeAsync(1100);
    expect(serverText()).toBe('burst');
    provider.destroy();
  });

  it('reconnects a stream refused with 429, rather than treating it as revoked', async () => {
    streamReplies.push(new Response(null, { status: 429, headers: { 'Retry-After': '30' } }));
    const provider = new PaperSyncProvider(PAPER_ID, { canEdit: false, canComment: false, userId: USER_A });
    await vi.advanceTimersByTimeAsync(0);
    expect(provider.status).toBe('offline');
    await vi.advanceTimersByTimeAsync(29_000);
    expect(streams).toHaveLength(0);
    await vi.advanceTimersByTimeAsync(1100);
    await connect(streams[0], false);
    expect(provider.status).toBe('synced');
    provider.destroy();
  });

  it('sends its cursor once comment access comes back, though it was built without it', async () => {
    // Built after a 'reset' from the read made before access came back.
    const provider = new PaperSyncProvider(PAPER_ID, { canEdit: true, canComment: false, userId: USER_A });
    await connect(streams[0]);
    provider.awareness.setLocalStateField('user', { id: USER_A });
    await vi.advanceTimersByTimeAsync(20_000);
    expect(awarenessPosts).toBe(0);
    provider.setCanComment(true);
    await vi.advanceTimersByTimeAsync(0);
    expect(awarenessPosts).toBe(1);
    await vi.advanceTimersByTimeAsync(16_000);
    expect(awarenessPosts).toBe(2);
    provider.setCanComment(false);
    await vi.advanceTimersByTimeAsync(40_000);
    expect(awarenessPosts).toBe(2);
    provider.destroy();
  });

  it("stops on a 401 instead of retrying, and keeps the edits for this user's next open only", async () => {
    const store = fakeStorage();
    vi.stubGlobal('localStorage', store);
    const provider = new PaperSyncProvider(PAPER_ID, { canEdit: true, canComment: true, userId: USER_A });
    await connect(streams[0]);
    syncReplies.push(new Response(null, { status: 401 }));
    provider.doc.getText('t').insert(0, 'draft');
    await vi.advanceTimersByTimeAsync(50);
    expect(provider.status).toBe('failed');
    // Whoever signs in next on this browser: a retry would post these as theirs.
    provider.doc.getText('t').insert(5, ' more');
    streams[0].push({ type: 'connected', canEdit: true });
    await vi.advanceTimersByTimeAsync(60_000);
    expect(syncCalls()).toBe(1);
    expect(keptText(provider)).toBe('draft more');

    pageHideOf()();
    expect(syncCalls()).toBe(1);
    expect(store.length).toBe(1);
    expect(store.key(0)).toContain(`${USER_A}:${PAPER_ID}`);
    provider.destroy();
  });

  it("sends nothing after a 401 once a signed-out reconnect gets a 404, and keeps the edits in this user's key", async () => {
    const store = fakeStorage();
    vi.stubGlobal('localStorage', store);
    const provider = new PaperSyncProvider(PAPER_ID, { canEdit: true, canComment: true, userId: USER_A });
    await connect(streams[0]);
    syncReplies.push(new Response(null, { status: 401 }));
    provider.doc.getText('t').insert(0, 'draft');
    await vi.advanceTimersByTimeAsync(50);
    expect(provider.status).toBe('failed');
    // Still signed out when the stream ends: the paper isn't public, so the reconnect gets a 404.
    streamReplies.push(new Response(null, { status: 404 }));
    streams[0].end();
    await vi.advanceTimersByTimeAsync(60_000);
    expect(provider.status).toBe('revoked');
    // Someone else may have signed in by now: pagehide must not post under their cookie.
    pageHideOf()();
    await vi.advanceTimersByTimeAsync(1000);
    expect(syncCalls()).toBe(1);
    expect(store.length).toBe(1);
    expect(store.key(0)).toContain(`${USER_A}:${PAPER_ID}`);
    provider.destroy();
  });

  it.each([400, 413])('stops for good on a %i, keeping the refused batch and what is typed after it', async (status) => {
    const store = fakeStorage();
    vi.stubGlobal('localStorage', store);
    const provider = new PaperSyncProvider(PAPER_ID, { canEdit: true, canComment: true, userId: USER_A });
    await connect(streams[0]);
    const seen = track(provider);
    syncReplies.push(new Response(null, { status }));
    provider.doc.getText('t').insert(0, 'big');
    await vi.advanceTimersByTimeAsync(50);
    expect(provider.status).toBe('failed');

    provider.doc.getText('t').insert(3, ' more');
    // Neither a reconnect nor time sends it again.
    streams[0].push({ type: 'connected', canEdit: true });
    await vi.advanceTimersByTimeAsync(60_000);
    expect(syncCalls()).toBe(1);
    expect(provider.status).toBe('failed');
    expect(seen.pending).toBe(true);
    expect(keptText(provider)).toBe('big more');

    // Not stored for the next open either: it would be refused again on every one.
    pageHideOf()();
    expect(store.length).toBe(0);
    expect(syncCalls()).toBe(1);
    provider.destroy();
  });

  it('stops on a 404 as revoked, keeping the edits and not retrying', async () => {
    const provider = new PaperSyncProvider(PAPER_ID, { canEdit: true, canComment: true, userId: USER_A });
    await connect(streams[0]);
    const seen = track(provider);
    syncReplies.push(new Response(null, { status: 404 }));
    provider.doc.getText('t').insert(0, 'gone');
    await vi.advanceTimersByTimeAsync(50);
    expect(provider.status).toBe('revoked');
    await vi.advanceTimersByTimeAsync(60_000);
    expect(syncCalls()).toBe(1);
    expect(seen.pending).toBe(true);
    expect(keptText(provider)).toBe('gone');
    provider.destroy();
  });

  it('backs off a 5xx, holding keystrokes typed during the delay for the retry', async () => {
    const provider = new PaperSyncProvider(PAPER_ID, { canEdit: true, canComment: true, userId: USER_A });
    await connect(streams[0]);
    const seen = track(provider);
    syncReplies.push(new Response(null, { status: 503 }), new Response(null, { status: 500 }));
    provider.doc.getText('t').insert(0, 'a');
    await vi.advanceTimersByTimeAsync(50);
    expect(syncCalls()).toBe(1);

    // 1 s backoff: typing doesn't send sooner.
    provider.doc.getText('t').insert(1, 'b');
    await vi.advanceTimersByTimeAsync(500);
    expect(syncCalls()).toBe(1);
    await vi.advanceTimersByTimeAsync(600);
    expect(syncCalls()).toBe(2);

    // Failed again: 2 s this time.
    provider.doc.getText('t').insert(2, 'c');
    await vi.advanceTimersByTimeAsync(1500);
    expect(syncCalls()).toBe(2);
    await vi.advanceTimersByTimeAsync(600);
    expect(syncCalls()).toBe(3);
    expect(serverText()).toBe('abc');
    expect(provider.status).toBe('synced');
    expect(seen.pending).toBe(false);
    provider.destroy();
  });

  it('keeps an in-flight send and a queued batch through pagehide, and the next open sends them', async () => {
    const store = fakeStorage();
    vi.stubGlobal('localStorage', store);
    const closing = new PaperSyncProvider(PAPER_ID, { canEdit: true, canComment: true, userId: USER_A });
    const pageHide = pageHideOf();
    await connect(streams[0]);
    const real = vi.mocked(fetch).getMockImplementation()!;
    // The tab is closing: no sync POST from here on is answered.
    vi.mocked(fetch).mockImplementation((url, init) => (String(url).includes('/sync') ? new Promise<Response>(() => {}) : real(url, init)));
    closing.doc.getText('t').insert(0, 'hello');
    await vi.advanceTimersByTimeAsync(50);
    closing.doc.getText('t').insert(5, ' world');
    pageHide();
    closing.destroy();
    expect(syncCalls()).toBe(2);
    expect(store.length).toBe(1);

    vi.mocked(fetch).mockImplementation(real);
    const next = new PaperSyncProvider(PAPER_ID, { canEdit: true, canComment: true, userId: USER_A });
    expect(next.doc.getText('t').toString()).toBe('hello world');
    await connect(streams[1]);
    await vi.advanceTimersByTimeAsync(200);
    expect(serverText()).toBe('hello world');
    // Acknowledged: not sent again on the open after.
    expect(store.length).toBe(0);
    next.destroy();
  });

  it("sends again what pagehide's final POST lost, when the page comes back", async () => {
    const store = fakeStorage();
    vi.stubGlobal('localStorage', store);
    const provider = new PaperSyncProvider(PAPER_ID, { canEdit: true, canComment: true, userId: USER_A });
    const pageHide = pageHideOf();
    await connect(streams[0]);
    const seen = track(provider);
    const real = vi.mocked(fetch).getMockImplementation()!;
    let answer!: () => void;
    let sync = 0;
    vi.mocked(fetch).mockImplementation(async (url, init) => {
      if (!String(url).includes('/sync')) return real(url, init);
      const n = ++sync;
      // The first is answered late, the final POST fails; then as usual.
      if (n === 1) await new Promise<void>((resolve) => (answer = resolve));
      if (n === 2) throw new TypeError('Failed to fetch');
      return real(url, init);
    });
    provider.doc.getText('t').insert(0, 'hello');
    await vi.advanceTimersByTimeAsync(50);
    provider.doc.getText('t').insert(5, ' world');
    pageHide();
    await vi.advanceTimersByTimeAsync(0);
    expect(store.length).toBe(1);

    answer();
    await vi.advanceTimersByTimeAsync(200);
    expect(serverText()).toBe('hello world');
    expect(seen.pending).toBe(false);
    expect(store.length).toBe(0);
    provider.destroy();
  });

  it('says edits are unsaved when access went while their POST was in flight and the POST failed', async () => {
    const provider = new PaperSyncProvider(PAPER_ID, { canEdit: true, canComment: true, userId: USER_A });
    await connect(streams[0]);
    const seen = track(provider);
    const real = vi.mocked(fetch).getMockImplementation()!;
    let fail!: () => void;
    vi.mocked(fetch).mockImplementation(async (url, init) => {
      if (!String(url).includes('/sync')) return real(url, init);
      await new Promise<void>((resolve) => (fail = resolve));
      return new Response(null, { status: 503 });
    });
    provider.doc.getText('t').insert(0, 'draft');
    await vi.advanceTimersByTimeAsync(50);
    // The stream's access event lands while the batch is out: nothing queued yet.
    streams[0].push({ type: 'access', canEdit: false });
    await vi.advanceTimersByTimeAsync(0);
    expect(provider.status).toBe('synced');
    fail();
    await vi.advanceTimersByTimeAsync(0);
    expect(provider.status).toBe('readonly');
    expect(seen.pending).toBe(true);
    expect(keptText(provider)).toBe('draft');
    await vi.advanceTimersByTimeAsync(60_000);
    expect(syncCalls()).toBe(1);
    provider.destroy();
  });

  it("never restores another user's unsent edits on a shared browser", async () => {
    const store = fakeStorage();
    vi.stubGlobal('localStorage', store);
    const closing = new PaperSyncProvider(PAPER_ID, { canEdit: true, canComment: true, userId: USER_A });
    await connect(streams[0]);
    vi.mocked(fetch).mockImplementation(async () => new Promise<Response>(() => {}));
    closing.doc.getText('t').insert(0, "A's draft");
    closing.destroy();
    expect(store.length).toBe(1);

    const other = new PaperSyncProvider(PAPER_ID, { canEdit: true, canComment: true, userId: USER_B });
    expect(other.doc.getText('t').toString()).toBe('');
    expect(keptText(other)).toBe('');
    other.destroy();
    // Still there for A.
    const again = new PaperSyncProvider(PAPER_ID, { canEdit: true, canComment: true, userId: USER_A });
    expect(again.doc.getText('t').toString()).toBe("A's draft");
    again.destroy();
  });

  it('restores and sends a closed tab\'s unsent edits once edit access arrives, though it was built without it', async () => {
    const store = fakeStorage();
    vi.stubGlobal('localStorage', store);
    const closing = new PaperSyncProvider(PAPER_ID, { canEdit: true, canComment: true, userId: USER_A });
    await connect(streams[0]);
    const realFetch = vi.mocked(fetch).getMockImplementation()!;
    vi.mocked(fetch).mockImplementation(async () => new Promise<Response>(() => {}));
    closing.doc.getText('t').insert(0, "A's draft");
    closing.destroy();
    expect(store.length).toBe(1);
    vi.mocked(fetch).mockImplementation(realFetch);

    // Opened while the page's read said view only (access was being changed), then edit access arrives.
    const viewer = new PaperSyncProvider(PAPER_ID, { canEdit: false, canComment: true, userId: USER_A });
    await connect(streams.at(-1)!, false);
    expect(viewer.doc.getText('t').toString()).toBe('');
    viewer.setCanEdit(true);
    await connect(streams.at(-1)!);
    await vi.advanceTimersByTimeAsync(1000);
    expect(viewer.doc.getText('t').toString()).toBe("A's draft");
    expect(serverText()).toBe("A's draft");
    viewer.destroy();
  });

  it("keeps a closed tab's key when the restored copy can't be stored, until the server has its edits", async () => {
    const store = fakeStorage();
    vi.stubGlobal('localStorage', store);
    const closing = new PaperSyncProvider(PAPER_ID, { canEdit: true, canComment: true, userId: USER_A });
    await connect(streams[0]);
    const real = vi.mocked(fetch).getMockImplementation()!;
    vi.mocked(fetch).mockImplementation((url, init) => (String(url).includes('/sync') ? new Promise<Response>(() => {}) : real(url, init)));
    closing.doc.getText('t').insert(0, 'offline work');
    closing.destroy();
    const [oldKey] = [store.key(0)!];

    // Full: this tab can't store a second copy.
    const setItem = vi.spyOn(store, 'setItem').mockImplementation(() => {
      throw new DOMException('full', 'QuotaExceededError');
    });
    let answer!: (r: Response) => void;
    vi.mocked(fetch).mockImplementation((url, init) => (String(url).includes('/sync') ? new Promise<Response>((r) => (answer = r)) : real(url, init)));
    const next = new PaperSyncProvider(PAPER_ID, { canEdit: true, canComment: true, userId: USER_A });
    expect(next.doc.getText('t').toString()).toBe('offline work');
    expect(store.getItem(oldKey)).not.toBeNull();
    // Closed again before the server answered: the old key still has it.
    await connect(streams[1]);
    await vi.advanceTimersByTimeAsync(50);
    expect(store.getItem(oldKey)).not.toBeNull();
    answer(Response.json({ seq: 1 }));
    await vi.advanceTimersByTimeAsync(0);
    expect(store.length).toBe(0);
    setItem.mockRestore();
    next.destroy();
  });

  it("sends restored edits and what's typed after them in separate POSTs past the merge cap", async () => {
    const store = fakeStorage();
    vi.stubGlobal('localStorage', store);
    const closing = new PaperSyncProvider(PAPER_ID, { canEdit: true, canComment: true, userId: USER_A });
    await connect(streams[0]);
    const real = vi.mocked(fetch).getMockImplementation()!;
    vi.mocked(fetch).mockImplementation((url, init) => (String(url).includes('/sync') ? new Promise<Response>(() => {}) : real(url, init)));
    closing.doc.getText('t').insert(0, 'x'.repeat(1_400_000));
    closing.destroy();

    vi.mocked(fetch).mockImplementation(real);
    const next = new PaperSyncProvider(PAPER_ID, { canEdit: true, canComment: true, userId: USER_A });
    // The editor shows the document once the server's state is in; typing comes after.
    await connect(streams[1]);
    next.doc.getText('t').insert(0, 'y'.repeat(200_000));
    await vi.advanceTimersByTimeAsync(200);
    // Merged, the restored edits and the typing would pass 1.5 MB: each goes on its own.
    expect(syncBodies.length).toBeGreaterThanOrEqual(2);
    expect(syncBodies.every((b) => b.length <= 1_500_000)).toBe(true);
    expect(serverText()).toBe('y'.repeat(200_000) + 'x'.repeat(1_400_000));
    next.destroy();
  });

  describe('a tab that got the public view', () => {
    const SQL = 'select secret_margin from deals';
    // The paper as stored: a data block with its SQL and ids.
    const stored = jsonToUpdate({
      type: 'doc',
      content: [{ type: 'dataBlock', attrs: { id: 'b1', kind: 'table', title: 'Deals', payload: null, sql: SQL, connectionId: 'conn-1', artifactId: 'art-1', sessionId: 'sess-1' } }],
    });
    const b64 = (u: Uint8Array) => Buffer.from(u).toString('base64');
    const publicState = () => b64(updateSanitizer(stored, { publicView: true }).state());
    /** The block as the server holds it after every POST. */
    const serverBlock = () => {
      const doc = docFromUpdate(stored);
      for (const body of syncBodies) Y.applyUpdate(doc, body);
      return fragmentOf(doc).get(0) as Y.XmlElement;
    };
    /** What y-tiptap does on the next change to the block: removes every attribute whose value is null. */
    const editBlock = (provider: PaperSyncProvider) => {
      const block = fragmentOf(provider.doc).get(0) as Y.XmlElement;
      for (const [key, value] of Object.entries(block.getAttributes())) if (value === null) block.removeAttribute(key);
      block.setAttribute('suggestion', null as never);
    };

    it('never edits that document once edit access is back, and asks the page for a new one', async () => {
      const provider = new PaperSyncProvider(PAPER_ID, { canEdit: false, canComment: false, userId: null });
      let resets = 0;
      provider.on('reset', () => resets++);
      streams[0].push({ type: 'state', update: publicState(), seq: 1, view: 'public' });
      streams[0].push({ type: 'connected', canEdit: false });
      await vi.advanceTimersByTimeAsync(0);
      expect((fragmentOf(provider.doc).get(0) as Y.XmlElement).getAttribute('sql')).toBeNull();

      // Signed in elsewhere: the page re-reads the paper (a meta nudge), and a reconnect says so too.
      provider.setCanEdit(true);
      streams[0].push({ type: 'connected', canEdit: true });
      await vi.advanceTimersByTimeAsync(0);
      // Had it reconnected, the server would send the paper as stored, which Yjs skips over items it has.
      for (const s of streams.slice(1)) {
        s.push({ type: 'state', update: b64(stored), seq: 1 });
        s.push({ type: 'connected', canEdit: true });
      }
      await vi.advanceTimersByTimeAsync(0);
      // Accepting a suggestion on the block, or Chart it.
      editBlock(provider);
      await vi.advanceTimersByTimeAsync(1000);

      expect(resets).toBeGreaterThanOrEqual(1);
      expect(provider.canEdit).toBe(false);
      expect(syncCalls()).toBe(0);
      expect(serverBlock().getAttributes()).toMatchObject({ sql: SQL, connectionId: 'conn-1', artifactId: 'art-1', sessionId: 'sess-1' });
      provider.destroy();

      // The page's new provider starts from the paper as stored: its edits keep the SQL.
      const fresh = new PaperSyncProvider(PAPER_ID, { canEdit: true, canComment: true, userId: USER_A });
      streams.at(-1)!.push({ type: 'state', update: b64(stored), seq: 1 });
      streams.at(-1)!.push({ type: 'connected', canEdit: true });
      await vi.advanceTimersByTimeAsync(0);
      editBlock(fresh);
      await vi.advanceTimersByTimeAsync(100);
      expect(syncCalls()).toBe(1);
      expect(serverBlock().getAttribute('sql')).toBe(SQL);
      fresh.destroy();
    });

    it("stops an editor's tab whose stream turned public (signed out elsewhere), sending nothing made on it", async () => {
      const provider = new PaperSyncProvider(PAPER_ID, { canEdit: true, canComment: true, userId: USER_A });
      streams[0].push({ type: 'state', update: b64(stored), seq: 1 });
      streams[0].push({ type: 'connected', canEdit: true });
      await vi.advanceTimersByTimeAsync(0);
      // A block added while the tab gets the public view: its values arrive as null.
      streams[0].push({ type: 'state', update: publicState(), seq: 1, view: 'public' });
      await vi.advanceTimersByTimeAsync(0);
      expect(provider.canEdit).toBe(false);
      editBlock(provider);
      await vi.advanceTimersByTimeAsync(1000);
      expect(keptText(provider)).toBe('');
      expect((provider as unknown as { outbox: Uint8Array[] }).outbox).toHaveLength(0);
      expect(syncCalls()).toBe(0);
      provider.destroy();
    });
  });

  it('sends nothing on a state it already has, though the document had a deletion', async () => {
    const doc = new Y.Doc();
    doc.getText('t').insert(0, 'abc');
    doc.getText('t').delete(0, 1);
    const provider = new PaperSyncProvider(PAPER_ID, { canEdit: true, canComment: true, userId: USER_A });
    streams[0].push({ type: 'state', update: Buffer.from(Y.encodeStateAsUpdate(doc)).toString('base64'), seq: 1 });
    streams[0].push({ type: 'connected', canEdit: true });
    await vi.advanceTimersByTimeAsync(100);
    // Sent again after a compaction: still nothing.
    streams[0].push({ type: 'state', update: Buffer.from(Y.encodeStateAsUpdate(doc)).toString('base64'), seq: 2 });
    await vi.advanceTimersByTimeAsync(100);
    expect(syncCalls()).toBe(0);
    // A deletion the server lacks still goes.
    provider.doc.getText('t').delete(0, 1);
    await vi.advanceTimersByTimeAsync(100);
    expect(syncCalls()).toBe(1);
    provider.destroy();
  });

  it('stores more than 2 MB unsent as parts the next open can send under the cap', async () => {
    const store = fakeStorage();
    vi.stubGlobal('localStorage', store);
    const closing = new PaperSyncProvider(PAPER_ID, { canEdit: true, canComment: true, userId: USER_A });
    await connect(streams[0]);
    const real = vi.mocked(fetch).getMockImplementation()!;
    vi.mocked(fetch).mockImplementation((url, init) => (String(url).includes('/sync') ? new Promise<Response>(() => {}) : real(url, init)));
    closing.doc.getText('t').insert(0, 'x'.repeat(1_200_000));
    await vi.advanceTimersByTimeAsync(50);
    closing.doc.getText('t').insert(0, 'y'.repeat(1_200_000));
    closing.destroy();

    vi.mocked(fetch).mockImplementation(real);
    const next = new PaperSyncProvider(PAPER_ID, { canEdit: true, canComment: true, userId: USER_A });
    await connect(streams[1]);
    await vi.advanceTimersByTimeAsync(200);
    expect(syncBodies.length).toBeGreaterThanOrEqual(2);
    expect(syncBodies.every((b) => b.length <= 1_500_000)).toBe(true);
    expect(serverText()).toBe('y'.repeat(1_200_000) + 'x'.repeat(1_200_000));
    expect(next.status).toBe('synced');
    next.destroy();
  });

  it("doesn't fold what is queued into one update past the cap when the state comes again", async () => {
    const provider = new PaperSyncProvider(PAPER_ID, { canEdit: true, canComment: true, userId: USER_A });
    await connect(streams[0]);
    // Offline: the sends fail, and more is typed meanwhile.
    syncReplies.push(new Response(null, { status: 503 }));
    provider.doc.getText('t').insert(0, 'x'.repeat(1_000_000));
    await vi.advanceTimersByTimeAsync(50);
    provider.doc.getText('t').insert(0, 'y'.repeat(1_000_000));
    // Back: the server's state, without any of it.
    streams[0].push({ type: 'state', update: emptyState, seq: 0 });
    await vi.advanceTimersByTimeAsync(5000);
    expect(syncBodies.every((b) => b.length <= 1_500_000)).toBe(true);
    expect(serverText()).toBe('y'.repeat(1_000_000) + 'x'.repeat(1_000_000));
    expect(provider.status).toBe('synced');
    provider.destroy();
  });

  it("sends no awareness for a viewer who can't comment", async () => {
    const reader = new PaperSyncProvider(PAPER_ID, { canEdit: false, canComment: false, userId: USER_A });
    await connect(streams[0], false);
    reader.awareness.setLocalStateField('cursor', { anchor: 1, head: 1 });
    await vi.advanceTimersByTimeAsync(20_000);
    reader.destroy();
    expect(awarenessPosts).toBe(0);

    const commenter = new PaperSyncProvider(PAPER_ID, { canEdit: false, canComment: true, userId: USER_A });
    await connect(streams[1], false);
    expect(awarenessPosts).toBe(1);
    commenter.destroy();
  });
});
