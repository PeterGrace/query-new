/**
 * query.new host bridge.
 *
 * This app runs inside a sandboxed WebContainer on its own origin. It has no
 * credentials and cannot reach query.new's API directly. Everything goes
 * through postMessage to the host page, which checks the viewer's access and
 * runs only the workflow's *saved* queries.
 *
 * Protocol (mirrored in the host: src/lib/workflow-app/bridge-protocol.ts):
 *   app  → host  { qn: 1, kind: 'hello' | 'query' | 'ask' | 'toast' | 'open-chat', id?, ... }
 *   host → app   { qn: 1, kind: 'context' | 'result' | 'delta' | 'status', id?, ... }
 */

export interface QueryResult<Row = Record<string, unknown>> {
  columns: string[];
  rows: Row[];
  truncated: boolean;
}

export interface AskResult {
  text: string;
  sessionUrl?: string;
}

export interface HostContext {
  theme: 'light' | 'dark' | 'vibe';
  /** The org's theme overrides by token name without "--"; applied by QnProvider. */
  tokens: { light: Record<string, string>; dark: Record<string, string> };
  user: { email: string; name: string } | null;
  workflow: { id: string; name: string; description: string | null } | null;
  queries: Record<string, { description?: string; params?: Record<string, { type: string; default?: unknown }>; columns?: string[] }>;
}

type Pending = {
  resolve: (value: unknown) => void;
  reject: (err: Error) => void;
  onDelta?: (text: string) => void;
  onStatus?: (status: string) => void;
};

const pending = new Map<string, Pending>();
const contextListeners = new Set<(ctx: HostContext) => void>();
type BuildListener = (active: boolean, files: string[], thumbnail: boolean) => void;
const buildListeners = new Set<BuildListener>();
// The host answers our 'hello' before React has mounted anything, so keep the
// latest build state and replay it to listeners that subscribe late.
let lastBuild: { active: boolean; files: string[]; thumbnail: boolean } | null = null;

/** Host build state (the builder writing files). Used by ./health. */
export function onBuildState(fn: BuildListener): () => void {
  buildListeners.add(fn);
  if (lastBuild) fn(lastBuild.active, lastBuild.files, lastBuild.thumbnail);
  return () => buildListeners.delete(fn);
}
let context: HostContext = { theme: 'light', tokens: { light: {}, dark: {} }, user: null, workflow: null, queries: {} };

const inHost = typeof window !== 'undefined' && window.parent !== window;

export function post(msg: Record<string, unknown>) {
  if (!inHost) return;
  // The host validates event.source; nothing secret travels app → host.
  window.parent.postMessage({ qn: 1, ...msg }, '*');
}

function nextId() {
  return Math.random().toString(36).slice(2) + Date.now().toString(36);
}

if (typeof window !== 'undefined') {
  window.addEventListener('message', (event) => {
    if (event.source !== window.parent) return;
    const msg = event.data;
    if (!msg || msg.qn !== 1) return;
    switch (msg.kind) {
      case 'context':
        context = msg.context as HostContext;
        contextListeners.forEach((fn) => fn(context));
        break;
      case 'build':
        lastBuild = { active: !!msg.active, files: Array.isArray(msg.files) ? msg.files.map(String) : [], thumbnail: msg.thumbnail === true };
        buildListeners.forEach((fn) => fn(lastBuild!.active, lastBuild!.files, lastBuild!.thumbnail));
        break;
      case 'delta':
        pending.get(msg.id)?.onDelta?.(String(msg.text ?? ''));
        break;
      case 'status':
        pending.get(msg.id)?.onStatus?.(String(msg.status ?? ''));
        break;
      case 'result': {
        const p = pending.get(msg.id);
        if (!p) return;
        pending.delete(msg.id);
        if (msg.ok) p.resolve(msg.data);
        else p.reject(new Error(String(msg.error ?? 'Request failed')));
        break;
      }
    }
  });
  post({ kind: 'hello' });
}

function request<T>(kind: string, payload: Record<string, unknown>, extra?: Partial<Pending>): Promise<T> {
  if (!inHost) {
    return Promise.reject(new Error('Not running inside query.new — open this app from its workflow page.'));
  }
  const id = nextId();
  return new Promise<T>((resolve, reject) => {
    pending.set(id, { resolve: resolve as (v: unknown) => void, reject, ...extra });
    post({ kind, id, ...payload });
  });
}

/** Run one of this workflow's saved queries by name. */
export function runQuery<Row = Record<string, unknown>>(
  name: string,
  params?: Record<string, unknown>,
): Promise<QueryResult<Row>> {
  return request<QueryResult<Row>>('query', { name, params: params ?? {} });
}

/**
 * Ask the workflow's AI analyst a question. It can explore the warehouse on
 * its own, so answers take from ~20s to a few minutes. `onDelta` receives the
 * full answer text so far as it streams; `onStatus` a short label for what the
 * analyst is doing ("Querying Snowflake…").
 */
export function ask(
  question: string,
  opts: { onDelta?: (text: string) => void; onStatus?: (status: string) => void } = {},
): Promise<AskResult> {
  return request<AskResult>('ask', { question }, opts);
}

/** Show a toast in the host UI. */
export function toast(message: string, tone: 'info' | 'success' | 'error' = 'info') {
  post({ kind: 'toast', message, tone });
}

/**
 * Open a full chat with the workflow's agent. If this page has already asked
 * the agent something, the host opens that conversation (the answer is there);
 * otherwise it opens a chat pre-filled with `question`. Nothing is sent.
 */
export function openInChat(question: string) {
  post({ kind: 'open-chat', question });
}

export function getContext(): HostContext {
  return context;
}

export function onContext(fn: (ctx: HostContext) => void): () => void {
  contextListeners.add(fn);
  return () => contextListeners.delete(fn);
}
