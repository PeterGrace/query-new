'use client';

import * as Y from 'yjs';
import { Awareness, applyAwarenessUpdate, encodeAwarenessUpdate, removeAwarenessStates } from 'y-protocols/awareness';
import { addsTo } from './yjs-diff';

// The browser end of a paper's sync (the server end: src/app/api/papers/[id]/
// stream and sync). Typing never waits on it: Yjs applies every keystroke to
// the local document at once, and this only ships the changes. Local updates
// are batched for SEND_INTERVAL_MS and POSTed in order, one request in flight;
// remote ones arrive on the stream. A failed send is kept and retried, and
// after a reconnect the server's state is merged and whatever the server is
// missing is sent, so nothing typed offline is lost. Closing the tab keeps
// what the server hasn't acknowledged in localStorage; the next open of the
// paper applies and sends it.
//
// The transport is this one class: a websocket server (e.g. Hocuspocus) could
// replace it without touching the editor.

const SEND_INTERVAL_MS = 30;
const AWARENESS_INTERVAL_MS = 50;
const AWARENESS_HEARTBEAT_MS = 15_000;
const RECONNECT_BASE_MS = 1000;
const RECONNECT_MAX_MS = 15_000;
/**
 * The most one POST merges: under /sync's 2 MB cap (MAX_UPDATE_BYTES), so
 * edits restored from a closed tab plus what's typed after them aren't merged
 * into a batch the server refuses for good.
 */
const MAX_BATCH_BYTES = 1_500_000;

/** Updates from the server: the provider doesn't send them back. */
export const REMOTE_ORIGIN = Symbol('paper-remote');
/** Edits a closed tab left unsent: queued as they were stored, not re-encoded from the doc. */
const RESTORED_ORIGIN = Symbol('paper-restored');
/**
 * One key per user and tab (`${prefix}${userId}:${paperId}:${clientId}`): two
 * tabs on a paper don't overwrite or clear each other's, and on a shared
 * browser one user's unsent edits are never sent as another's.
 */
const UNSENT_PREFIX = 'paper-unsent:';

/** localStorage, or null where there is none (SSR, tests) or it is blocked. */
function storage(): Storage | null {
  try {
    return typeof localStorage === 'undefined' ? null : localStorage;
  } catch {
    return null;
  }
}

/**
 * 'failed': the server refused an edit for good (too big, malformed), or the
 * user was signed out; nothing more is sent until a reload. 'readonly': edit
 * access was lost with edits unsent; they stay in this tab, and go out if
 * access comes back.
 */
export type PaperSyncStatus = 'connecting' | 'synced' | 'offline' | 'revoked' | 'failed' | 'readonly';

interface ProviderEvents {
  status: (status: PaperSyncStatus) => void;
  comments: () => void;
  meta: () => void;
  /** Local changes not yet stored on the server. */
  pending: (pending: boolean) => void;
  /** The first server state is in (TipTap's UniqueID waits for it before adding ids). */
  synced: () => void;
  /** Edit access is back on a document that holds the public view: the page replaces the provider (and its document) to edit. */
  reset: () => void;
}

function toBase64(bytes: Uint8Array): string {
  let binary = '';
  for (let i = 0; i < bytes.length; i += 0x8000) binary += String.fromCharCode(...bytes.subarray(i, i + 0x8000));
  return btoa(binary);
}

/** A 429's Retry-After, in ms; 0 for anything else. */
function retryAfterMs(res: Response): number {
  if (res.status !== 429) return 0;
  const seconds = Number(res.headers.get('Retry-After'));
  return Number.isFinite(seconds) && seconds > 0 ? Math.min(seconds, 120) * 1000 : 0;
}

function fromBase64(text: string): Uint8Array {
  const binary = atob(text);
  const bytes = new Uint8Array(binary.length);
  for (let i = 0; i < binary.length; i++) bytes[i] = binary.charCodeAt(i);
  return bytes;
}

export class PaperSyncProvider {
  readonly doc: Y.Doc;
  readonly awareness: Awareness;
  readonly clientId: string;
  status: PaperSyncStatus = 'connecting';
  /** The first server state has been applied: the editor may show the document. */
  synced = false;
  canEdit: boolean;

  private readonly paperId: string;
  /** The signed-in user's profile id; null signed out (nothing is stored). */
  private readonly userId: string | null;
  /** Awareness is relayed only for those who can comment; the others' posts would be refused. */
  private canComment: boolean;
  /** Edit access was had at some point: local changes made after losing it are kept, not dropped. */
  private hadEditAccess: boolean;
  private listeners: { [K in keyof ProviderEvents]: Set<ProviderEvents[K]> } = {
    status: new Set(),
    comments: new Set(),
    meta: new Set(),
    pending: new Set(),
    synced: new Set(),
    reset: new Set(),
  };
  private outbox: Uint8Array[] = [];
  private sending = false;
  /** The batch POSTed and not yet acknowledged. */
  private inFlight: Uint8Array | null = null;
  /** What pagehide sent beside the request in flight, until acknowledged. */
  private sideSend: Uint8Array | null = null;
  /** This tab's unsent key holds something, to remove once everything is acknowledged. */
  private stored = false;
  /** /sync answered 401: signed out in another tab. Nothing more is sent; what's unsent is kept for this user's next open. */
  private signedOut = false;
  /** Closed tabs' keys whose edits this tab restored but couldn't store again: removed once acknowledged. */
  private inheritedKeys: string[] = [];
  private sendTimer: ReturnType<typeof setTimeout> | null = null;
  /** A failed send's backoff: typing meanwhile waits for it instead of sending sooner. */
  private retryTimer: ReturnType<typeof setTimeout> | null = null;
  private awarenessTimer: ReturnType<typeof setTimeout> | null = null;
  private awarenessHeartbeat: ReturnType<typeof setInterval> | null = null;
  private reconnectTimer: ReturnType<typeof setTimeout> | null = null;
  private failures = 0;
  /** Sync POSTs failed in a row, for the send backoff (failures counts the stream's). */
  private sendFailures = 0;
  private abort: AbortController | null = null;
  private destroyed = false;
  /**
   * The stream sent the public view (public-view.ts): this document holds
   * null under the ids of the blocks' real SQL and ids, and Yjs never takes
   * the real values over items it has. An edit made on it (y-tiptap removes
   * attributes that are null) would delete them for everyone, so nothing made
   * on it is sent, and regaining edit access asks for a new provider ('reset').
   */
  private publicView = false;

  constructor(paperId: string, opts: { canEdit: boolean; canComment: boolean; userId: string | null }) {
    this.paperId = paperId;
    this.userId = opts.userId;
    this.canEdit = opts.canEdit;
    this.canComment = opts.canComment;
    this.hadEditAccess = opts.canEdit;
    this.doc = new Y.Doc();
    this.awareness = new Awareness(this.doc);
    this.clientId = `${this.doc.clientID}-${Math.random().toString(36).slice(2, 8)}`;
    this.doc.on('update', this.onDocUpdate);
    if (this.canEdit) this.restoreUnsent();
    this.awareness.on('update', this.onAwarenessUpdate);
    if (this.canComment) this.startHeartbeat();
    window.addEventListener('online', this.reconnectNow);
    window.addEventListener('pagehide', this.onPageHide);
    void this.connect();
  }

  on<K extends keyof ProviderEvents>(event: K, cb: ProviderEvents[K]): () => void {
    this.listeners[event].add(cb);
    return () => this.listeners[event].delete(cb);
  }

  off<K extends keyof ProviderEvents>(event: K, cb: ProviderEvents[K]): void {
    this.listeners[event].delete(cb);
  }

  private emit<K extends keyof ProviderEvents>(event: K, ...args: Parameters<ProviderEvents[K]>): void {
    for (const cb of this.listeners[event]) (cb as (...a: Parameters<ProviderEvents[K]>) => void)(...args);
  }

  private setStatus(status: PaperSyncStatus): void {
    if (this.status === status) return;
    // 'failed' lasts until a reload, 'readonly' until edit access is back (setCanEdit); only losing access overrides them.
    if ((this.status === 'failed' || this.status === 'readonly') && status !== 'revoked') return;
    this.status = status;
    this.emit('status', status);
  }

  /**
   * Edit access changed (the page re-read the paper). Losing it stops sending
   * and keeps what's unsent; regaining it reconnects, so the server's state
   * is reconciled and everything it lacks is sent.
   */
  setCanEdit(canEdit: boolean): void {
    if (canEdit === this.canEdit || this.destroyed) return;
    if (canEdit && this.publicView) {
      this.emit('reset');
      return;
    }
    this.canEdit = canEdit;
    if (!canEdit) {
      if (this.outbox.length > 0) this.setStatus('readonly');
      return;
    }
    // Built without edit access, it never restored what a closed tab left unsent: now it can send it.
    if (!this.hadEditAccess) this.restoreUnsent();
    this.hadEditAccess = true;
    if (this.status === 'readonly') {
      this.status = 'connecting';
      this.emit('status', 'connecting');
    }
    if (this.reconnectTimer) clearTimeout(this.reconnectTimer);
    this.reconnectTimer = null;
    void this.connect();
  }

  /**
   * Comment access changed (the page re-read the paper): a provider built
   * from a read made before access came back would otherwise send no cursor.
   */
  setCanComment(canComment: boolean): void {
    if (canComment === this.canComment || this.destroyed) return;
    this.canComment = canComment;
    if (this.awarenessHeartbeat) clearInterval(this.awarenessHeartbeat);
    this.awarenessHeartbeat = null;
    if (!canComment) return;
    this.startHeartbeat();
    this.sendAwareness();
  }

  private startHeartbeat(): void {
    this.awarenessHeartbeat = setInterval(() => this.sendAwareness(), AWARENESS_HEARTBEAT_MS);
  }

  /** The server says edit access changed: follow it, and have the page re-read the paper so the editor does too. */
  private applyAccess(canEdit: boolean): void {
    if (canEdit === this.canEdit) return;
    this.setCanEdit(canEdit);
    this.emit('meta');
  }

  private onDocUpdate = (update: Uint8Array, origin: unknown): void => {
    if (origin === REMOTE_ORIGIN || origin === RESTORED_ORIGIN) return;
    // Made on the public view: never sent nor stored (see publicView).
    if (this.publicView) return;
    if (!this.canEdit) {
      // Typed after access was lost, before the editor turned read-only: kept here, not sent.
      if (!this.hadEditAccess) return;
      this.outbox.push(update);
      this.emit('pending', true);
      this.setStatus('readonly');
      return;
    }
    this.outbox.push(update);
    this.emit('pending', true);
    this.scheduleSend();
  };

  private scheduleSend(): void {
    if (this.sendTimer || this.sending || this.retryTimer) return;
    this.sendTimer = setTimeout(() => {
      this.sendTimer = null;
      void this.flush();
    }, SEND_INTERVAL_MS);
  }

  private post(update: Uint8Array): Promise<Response> {
    return fetch(`/api/papers/${this.paperId}/sync?clientId=${encodeURIComponent(this.clientId)}`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/octet-stream' },
      body: update as BodyInit,
      keepalive: update.length < 60_000,
    });
  }

  private async flush(): Promise<void> {
    // signedOut: also once a later 404 made the status 'revoked', so no POST goes out under the next cookie.
    if (this.sending || this.outbox.length === 0 || this.destroyed || this.status === 'failed' || this.signedOut || !this.canEdit) return;
    this.sending = true;
    let n = 1;
    let size = this.outbox[0].length;
    while (n < this.outbox.length && size + this.outbox[n].length <= MAX_BATCH_BYTES) size += this.outbox[n++].length;
    const batch = this.outbox.slice(0, n);
    this.outbox = this.outbox.slice(n);
    const update = batch.length === 1 ? batch[0] : Y.mergeUpdates(batch);
    this.inFlight = update;
    let wait = 0;
    try {
      const res = await this.post(update);
      this.inFlight = null;
      if (res.status === 403) {
        // Edit access was taken away (e.g. removed from the session's
        // members, which sends no meta event). Dropped, the header would say
        // saved: keep the edits in this tab and stop sending.
        this.outbox = [update, ...this.outbox];
        this.sending = false;
        this.setStatus('readonly');
        this.applyAccess(false);
        return;
      } else if (res.status === 404) {
        // The paper is gone, or no longer shared with us.
        this.outbox = [update, ...this.outbox];
        this.sending = false;
        this.setStatus('revoked');
        return;
      } else if (res.status === 401) {
        // Signed out (in another tab). A retry would post these edits under
        // whoever signs in next on this browser: stop, keep them in this tab
        // and in this user's key (onPageHide), and say they aren't saved.
        this.outbox = [update, ...this.outbox];
        this.sending = false;
        this.signedOut = true;
        this.setStatus('failed');
        return;
      } else if (res.status === 400 || res.status === 413) {
        // Refused for good: retrying would only merge newer edits into a batch
        // the server will never take. Stop, keep the edits in this tab, and
        // let the page say they aren't saved.
        this.outbox = [update, ...this.outbox];
        this.sending = false;
        this.setStatus('failed');
        return;
      } else if (!res.ok) {
        // 429 (the per-user byte budget) and 5xx: retried.
        wait = retryAfterMs(res);
        throw new Error(`sync ${res.status}`);
      }
    } catch {
      // Kept in order ahead of anything typed since, and retried with backoff.
      this.inFlight = null;
      this.outbox = [update, ...this.outbox];
      this.sending = false;
      if (!this.canEdit) {
        // Access went while it was in flight (setCanEdit saw an empty outbox):
        // no retry will send it, so say it isn't saved rather than "View only".
        this.setStatus('readonly');
        return;
      }
      this.sendFailures++;
      this.retryTimer = setTimeout(() => {
        this.retryTimer = null;
        this.scheduleSend();
      }, Math.max(wait, Math.min(RECONNECT_MAX_MS, RECONNECT_BASE_MS * 2 ** Math.min(this.sendFailures - 1, 4))));
      return;
    }
    this.sendFailures = 0;
    this.sending = false;
    if (this.outbox.length > 0) this.scheduleSend();
    else {
      this.emit('pending', false);
      this.dropStoredIfSent();
    }
  }

  /** This user's keys for this paper. */
  private get unsentPrefix(): string {
    return `${UNSENT_PREFIX}${this.userId}:${this.paperId}:`;
  }

  private get unsentKey(): string {
    return `${this.unsentPrefix}${this.clientId}`;
  }

  /**
   * Everything not acknowledged yet, in this tab's key; best effort (quota,
   * private mode). False when it couldn't be stored. Stored as merged chunks
   * of at most MAX_BATCH_BYTES (a JSON array), not one update: past /sync's
   * 2 MB, one would be refused for good on the next open.
   */
  private persistUnsent(): boolean {
    const store = this.userId ? storage() : null;
    if (!store) return false;
    const parts = [this.inFlight, this.sideSend, ...this.outbox].filter((u): u is Uint8Array => !!u);
    try {
      if (parts.length === 0) {
        if (this.stored) store.removeItem(this.unsentKey);
        this.stored = false;
        return true;
      }
      const chunks: Uint8Array[][] = [];
      let size = 0;
      for (const part of parts) {
        if (chunks.length === 0 || size + part.length > MAX_BATCH_BYTES) {
          chunks.push([]);
          size = 0;
        }
        chunks.at(-1)!.push(part);
        size += part.length;
      }
      store.setItem(this.unsentKey, JSON.stringify(chunks.map((c) => toBase64(c.length === 1 ? c[0] : Y.mergeUpdates(c)))));
      this.stored = true;
      return true;
    } catch {
      // Full or blocked: the final POST is all there is.
      return false;
    }
  }

  private dropStoredIfSent(): void {
    if (this.inFlight || this.sideSend || this.outbox.length > 0) return;
    this.clearStored();
  }

  private clearStored(): void {
    const keys = [...(this.stored ? [this.unsentKey] : []), ...this.inheritedKeys];
    this.stored = false;
    this.inheritedKeys = [];
    if (keys.length === 0) return;
    try {
      for (const key of keys) storage()?.removeItem(key);
    } catch {
      // Blocked storage: nothing was stored.
    }
  }

  /**
   * Edits this user's closed tabs left unsent for this paper: applied (a
   * no-op for what the doc or the server already has) and queued as stored,
   * one batch per stored chunk, since they may depend on server state this doc doesn't
   * have yet. Moved under this tab's key before the old ones go, so a crash in
   * between loses nothing; when this tab's copy can't be stored (quota), the
   * old keys stay until the server acknowledges their edits.
   */
  private restoreUnsent(): void {
    const store = this.userId ? storage() : null;
    if (!store) return;
    const prefix = this.unsentPrefix;
    const keys: string[] = [];
    let keep = false;
    try {
      for (let i = 0; i < store.length; i++) {
        const key = store.key(i);
        if (key?.startsWith(prefix)) keys.push(key);
      }
      const updates = keys
        .map((key) => store.getItem(key))
        .filter((v): v is string => !!v)
        // A JSON array of chunks (persistUnsent); base64 alone, as an earlier build stored it.
        .flatMap((v) => (v.startsWith('[') ? (JSON.parse(v) as string[]) : [v]))
        .map(fromBase64);
      if (updates.length > 0) {
        for (const update of updates) {
          Y.applyUpdate(this.doc, update, RESTORED_ORIGIN);
          this.outbox.push(update);
        }
        keep = !this.persistUnsent();
        this.scheduleSend();
      }
    } catch (err) {
      // Unreadable (corrupt, or another format): dropped below rather than tried on every open.
      console.warn('[paper] could not restore unsent edits', err);
    }
    if (keep) {
      this.inheritedKeys = keys;
      return;
    }
    try {
      for (const key of keys) store.removeItem(key);
    } catch {
      // Blocked storage.
    }
  }

  private onAwarenessUpdate = ({ added, updated, removed }: { added: number[]; updated: number[]; removed: number[] }, origin: unknown): void => {
    if (origin === REMOTE_ORIGIN) return;
    const changed = [...added, ...updated, ...removed];
    if (!changed.includes(this.doc.clientID)) return;
    if (this.awarenessTimer) return;
    this.awarenessTimer = setTimeout(() => {
      this.awarenessTimer = null;
      this.sendAwareness();
    }, AWARENESS_INTERVAL_MS);
  };

  private sendAwareness(): void {
    if (this.destroyed || !this.canComment || this.status !== 'synced') return;
    const update = encodeAwarenessUpdate(this.awareness, [this.doc.clientID]);
    void fetch(`/api/papers/${this.paperId}/awareness`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ clientId: this.clientId, update: toBase64(update) }),
      keepalive: true,
    }).catch(() => {});
  }

  private onPageHide = (): void => {
    // Tell the others this cursor is gone, and send what's left.
    this.awareness.setLocalState(null);
    this.sendAwareness();
    // Neither the request in flight nor the final POST may land (closed
    // tab, a body over keepalive's limit), so what isn't acknowledged is
    // kept for the next open. Not what the server refused for good: it
    // would be refused again on every open. A 401's edits are kept for this user.
    if (this.status === 'failed' || this.signedOut) {
      if (this.signedOut) this.persistUnsent();
      else this.clearStored();
      return;
    }
    this.persistUnsent();
    if (this.sending && this.outbox.length > 0 && this.canEdit && !this.sideSend) {
      // flush() would wait for the request in flight, and the page or the
      // provider may not be there when it lands. Yjs updates apply in any
      // order, so the rest goes now, on its own.
      const rest = this.outbox.length === 1 ? this.outbox[0] : Y.mergeUpdates(this.outbox);
      this.outbox = [];
      this.sideSend = rest;
      void this.post(rest)
        .then((res) => {
          if (!res.ok) throw new Error(`sync ${res.status}`);
          this.sideSend = null;
          this.dropStoredIfSent();
        })
        .catch(() => {
          // The page came back (bfcache): send it the usual way. Gone, the stored copy has it.
          if (this.destroyed) return;
          this.sideSend = null;
          this.outbox = [rest, ...this.outbox];
          this.scheduleSend();
        });
      return;
    }
    void this.flush();
  };

  private reconnectNow = (): void => {
    if (this.status === 'offline') {
      if (this.reconnectTimer) clearTimeout(this.reconnectTimer);
      this.reconnectTimer = null;
      void this.connect();
    }
  };

  private applyRemote(update: Uint8Array): void {
    Y.applyUpdate(this.doc, update, REMOTE_ORIGIN);
  }

  /** After the server's whole state: send it whatever only this client has (typed offline, or lost in flight). */
  private reconcile(serverState: Uint8Array): void {
    if (!this.canEdit || this.publicView) return;
    const missing = Y.encodeStateAsUpdate(this.doc, Y.encodeStateVectorFromUpdate(serverState));
    const queued = [this.inFlight, this.sideSend, ...this.outbox].filter((u): u is Uint8Array => !!u);
    if (missing.length > MAX_BATCH_BYTES && queued.length > 0) {
      // Mostly what's queued, which goes in batches under the cap: as one
      // update past /sync's 2 MB it would be refused for good. Only what the
      // queue lacks goes, after it (its structs follow the queued ones).
      const known = Y.mergeUpdates([serverState, ...queued]);
      const rest = Y.encodeStateAsUpdate(this.doc, Y.encodeStateVectorFromUpdate(known));
      if (addsTo(rest, known)) this.queueReconciled(rest, false);
      return;
    }
    // Not the empty 2 bytes once the document had a deletion: what the server has already is not sent again.
    if (addsTo(missing, serverState)) this.queueReconciled(missing, true);
  }

  private queueReconciled(update: Uint8Array, first: boolean): void {
    if (first) this.outbox.unshift(update);
    else this.outbox.push(update);
    this.emit('pending', true);
    this.scheduleSend();
  }

  private handleEvent(event: { type: string; update?: string; clientId?: string; canEdit?: boolean; view?: string }): void {
    switch (event.type) {
      case 'state': {
        if (event.view === 'public' && !this.publicView) {
          // Signed out (or into another org) since this tab opened: what's
          // queued was made on the paper as stored, and stays for the
          // provider that replaces this one; nothing more is.
          this.publicView = true;
          if (this.canEdit) this.applyAccess(false);
        }
        const state = fromBase64(event.update ?? '');
        this.applyRemote(state);
        this.reconcile(state);
        if (!this.synced) {
          this.synced = true;
          this.emit('synced');
        }
        break;
      }
      case 'update':
        if (event.update && event.clientId !== this.clientId) this.applyRemote(fromBase64(event.update));
        break;
      case 'awareness':
        if (event.update && event.clientId && event.clientId !== this.clientId) {
          // A client that goes quiet is dropped by Awareness after 30 s; each one re-sends every 15 s.
          applyAwarenessUpdate(this.awareness, fromBase64(event.update), REMOTE_ORIGIN);
        }
        break;
      case 'connected':
        this.failures = 0;
        this.setStatus('synced');
        this.sendAwareness();
        // Last: regaining edit access reconnects.
        if (typeof event.canEdit === 'boolean') this.applyAccess(event.canEdit);
        break;
      case 'access':
        if (typeof event.canEdit === 'boolean') this.applyAccess(event.canEdit);
        break;
      case 'comments':
        this.emit('comments');
        break;
      case 'meta':
        this.emit('meta');
        break;
      case 'revoked':
        this.setStatus('revoked');
        this.destroyed = true;
        break;
    }
  }

  private async connect(): Promise<void> {
    if (this.destroyed) return;
    this.abort?.abort();
    const abort = new AbortController();
    this.abort = abort;
    this.setStatus('connecting');
    let wait = 0;
    try {
      const res = await fetch(`/api/papers/${this.paperId}/stream`, { signal: abort.signal, cache: 'no-store' });
      if (res.status === 404 || res.status === 403) {
        this.setStatus('revoked');
        return;
      }
      if (!res.ok || !res.body) {
        // 429 (too many readers): retried like a lost stream, not revoked.
        wait = retryAfterMs(res);
        throw new Error(`stream ${res.status}`);
      }
      const reader = res.body.getReader();
      const decoder = new TextDecoder();
      let buffer = '';
      for (;;) {
        const { done, value } = await reader.read();
        if (done) break;
        buffer += decoder.decode(value, { stream: true });
        let newline: number;
        while ((newline = buffer.indexOf('\n')) !== -1) {
          const line = buffer.slice(0, newline);
          buffer = buffer.slice(newline + 1);
          if (!line.trim()) continue;
          try {
            this.handleEvent(JSON.parse(line));
          } catch (err) {
            console.error('[paper] bad stream event', err);
          }
        }
      }
    } catch (err) {
      if (abort.signal.aborted) return;
      console.warn('[paper] stream lost', err);
    }
    if (this.destroyed || abort.signal.aborted || (this.status as PaperSyncStatus) === 'revoked') return;
    // The stream ended (deploy, maxDuration, network): reconnect with backoff.
    this.failures++;
    this.setStatus('offline');
    const delay = Math.min(RECONNECT_MAX_MS, RECONNECT_BASE_MS * 2 ** Math.min(this.failures - 1, 4));
    this.reconnectTimer = setTimeout(() => {
      this.reconnectTimer = null;
      void this.connect();
    }, Math.max(wait, this.failures === 1 ? 250 : delay));
  }

  destroy(): void {
    if (this.destroyed && !this.abort) return;
    this.onPageHide();
    this.destroyed = true;
    this.abort?.abort();
    this.abort = null;
    if (this.sendTimer) clearTimeout(this.sendTimer);
    if (this.retryTimer) clearTimeout(this.retryTimer);
    if (this.awarenessTimer) clearTimeout(this.awarenessTimer);
    if (this.awarenessHeartbeat) clearInterval(this.awarenessHeartbeat);
    if (this.reconnectTimer) clearTimeout(this.reconnectTimer);
    window.removeEventListener('online', this.reconnectNow);
    window.removeEventListener('pagehide', this.onPageHide);
    removeAwarenessStates(this.awareness, [...this.awareness.getStates().keys()].filter((id) => id !== this.doc.clientID), 'destroy');
    this.awareness.destroy();
    this.doc.off('update', this.onDocUpdate);
  }
}
