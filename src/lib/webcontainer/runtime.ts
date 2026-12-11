import type { FileSystemTree, WebContainer, WebContainerProcess } from '@webcontainer/api';
import type { AppFiles } from '@/lib/workflow-app/types';
import { computeStubs } from '@/lib/workflow-app/stubs';
import { DEFAULT_APP_FILES, TEMPLATE_FILES } from './template.generated';

const TEMPLATE_PATHS = [...Object.keys(TEMPLATE_FILES), ...Object.keys(DEFAULT_APP_FILES)];

/**
 * Browser-side runtime for workflow apps. One WebContainer per page (the API
 * allows exactly one boot), reused across workflows: switching apps swaps the
 * `src/` tree and keeps `node_modules`, so only the first app pays for install.
 */

export type RuntimeStatus =
  | 'idle'
  | 'unsupported'
  | 'booting'
  | 'installing'
  | 'starting'
  | 'ready'
  | 'error';

export interface LogLine {
  id: number;
  at: number;
  source: 'install' | 'dev' | 'system' | 'preview';
  level: 'info' | 'warn' | 'error';
  text: string;
}

export interface PreviewError {
  id: number;
  at: number;
  kind: 'build' | 'runtime' | 'console';
  message: string;
}

export interface RuntimeState {
  status: RuntimeStatus;
  url: string | null;
  error: string | null;
  logs: LogLine[];
  errors: PreviewError[];
  /** ms timestamps per phase, for the boot progress UI. */
  phaseStartedAt: Partial<Record<RuntimeStatus, number>>;
  /** Bumped when files change so the preview can flash "updated". */
  revision: number;
}

const MAX_LOGS = 600;
const ANSI = /\u001b\[[0-9;?]*[A-Za-z]|\u001b\][^\u0007]*\u0007/g;

let seq = 0;

class AppRuntime {
  private wc: WebContainer | null = null;
  private booting: Promise<WebContainer> | null = null;
  private installed = false;
  private dev: WebContainerProcess | null = null;
  private mounted: AppFiles = {};
  /** Placeholder modules for imports not written yet (container-only, never saved). */
  private stubs: AppFiles = {};
  private workflowKey: string | null = null;
  private listeners = new Set<(s: RuntimeState) => void>();
  private state: RuntimeState = {
    status: 'idle',
    url: null,
    error: null,
    logs: [],
    errors: [],
    phaseStartedAt: {},
    revision: 0,
  };

  getState(): RuntimeState {
    return this.state;
  }

  subscribe(fn: (s: RuntimeState) => void): () => void {
    this.listeners.add(fn);
    fn(this.state);
    return () => this.listeners.delete(fn);
  }

  private set(patch: Partial<RuntimeState>) {
    if (patch.status && patch.status !== this.state.status) {
      patch.phaseStartedAt = { ...this.state.phaseStartedAt, [patch.status]: Date.now() };
    }
    this.state = { ...this.state, ...patch };
    this.listeners.forEach((fn) => fn(this.state));
  }

  log(source: LogLine['source'], text: string, level: LogLine['level'] = 'info') {
    // npm draws a spinner as lone "\ | / -" frames; they're noise in a log view.
    const lines = text
      .replace(ANSI, '')
      .split(/\r?\n/)
      .map((l) => l.trimEnd())
      .filter((l) => l.trim() && !/^[\\|/-]$/.test(l.trim()));
    if (!lines.length) return;
    const next = [...this.state.logs, ...lines.map((l) => ({ id: ++seq, at: Date.now(), source, level, text: l }))];
    this.set({ logs: next.slice(-MAX_LOGS) });
  }

  /** Vite compiler output since the last file sync — the precise "what's wrong". */
  private compilerErrors: string[] = [];

  private pushError(kind: PreviewError['kind'], message: string) {
    const msg = message.replace(ANSI, '').trim();
    if (!msg) return;
    if (kind === 'build' && !this.compilerErrors.includes(msg)) this.compilerErrors = [...this.compilerErrors, msg].slice(-5);
    // Vite repeats the same transform error on every HMR tick; keep one.
    if (this.state.errors.some((e) => e.message === msg)) return;
    this.set({ errors: [...this.state.errors, { id: ++seq, at: Date.now(), kind, message: msg.slice(0, 4000) }].slice(-20) });
  }

  clearErrors() {
    this.set({ errors: [] });
  }

  /**
   * Replace the error list with the app's own post-build verdict. Errors seen
   * mid-build (half-written files) are dropped; only what's still broken
   * when the build settles is shown.
   */
  setHealth(ok: boolean, message: string) {
    if (ok) {
      this.set({ errors: [] });
      return;
    }
    // One consolidated error. Vite's own compiler output (captured from the
    // dev server) is the most precise — line, column, code frame — so it
    // leads; the app's verdict follows.
    const detail = [...new Set([...this.compilerErrors, message || 'The app failed its health check'])].join('\n\n');
    this.set({ errors: [{ id: ++seq, at: Date.now(), kind: 'build', message: detail.slice(0, 8000) }] });
  }

  /** Why this browser can't run a WebContainer, or null if it can. */
  static unsupportedReason(): string | null {
    if (typeof window === 'undefined') return 'Not in a browser';
    if (!window.crossOriginIsolated) {
      return 'This page is not cross-origin isolated, so the in-browser sandbox can’t start. Chrome, Edge, Arc, Brave and Firefox are supported; Safari is not yet.';
    }
    if (typeof SharedArrayBuffer === 'undefined') return 'SharedArrayBuffer is unavailable in this browser.';
    return null;
  }

  private async boot(): Promise<WebContainer> {
    if (this.wc) return this.wc;
    if (!this.booting) {
      this.booting = (async () => {
        this.set({ status: 'booting', error: null });
        this.log('system', 'Booting WebContainer…');
        const api = await import('@webcontainer/api');
        const key = process.env.NEXT_PUBLIC_WEBCONTAINER_API_KEY;
        if (key) api.configureAPIKey(key);
        const wc = await api.WebContainer.boot({
          coep: 'credentialless',
          workdirName: 'query-new-app',
          forwardPreviewErrors: true,
        });
        wc.on('server-ready', (_port, url) => {
          this.log('system', `Dev server ready at ${url}`);
          this.set({ status: 'ready', url });
        });
        wc.on('error', (e) => {
          this.log('system', e.message, 'error');
          this.set({ status: 'error', error: e.message });
        });
        wc.on('preview-message', (m) => {
          const msg = m as unknown as { type: string; message?: string; args?: unknown[]; stack?: string };
          const text = msg.message ?? (msg.args ?? []).map((a) => (typeof a === 'string' ? a : JSON.stringify(a))).join(' ');
          const kind: PreviewError['kind'] = msg.type === 'PREVIEW_CONSOLE_ERROR' ? 'console' : 'runtime';
          this.log('preview', text, 'error');
          // React logs a noisy "The above error occurred…" after a boundary
          // catches; the thrown error itself is already captured.
          if (!/The above error occurred/.test(text)) this.pushError(kind, text + (msg.stack ? '\n' + msg.stack : ''));
        });
        this.wc = wc;
        return wc;
      })().catch((err) => {
        this.booting = null;
        const message = err instanceof Error ? err.message : String(err);
        this.set({ status: 'error', error: message });
        this.log('system', message, 'error');
        throw err;
      });
    }
    return this.booting;
  }

  /**
   * All container work (start, sync, restart) runs through this queue.
   * Overlapping starts used to race: two `npm install`s, two Vite processes,
   * and the loser dying on the strict port — which read as "the sandbox
   * stopped" until the user reloaded.
   */
  private queue: Promise<unknown> = Promise.resolve();
  private enqueue<T>(task: () => Promise<T>): Promise<T> {
    const run = this.queue.then(task, task);
    this.queue = run.catch(() => {});
    return run;
  }

  /**
   * Show `workflowKey`'s app: boot (once), install (once), start Vite (once),
   * and make the container's files match `files`. Switching to a different
   * key swaps `src/` and keeps `node_modules` warm; the same key just syncs.
   */
  start(workflowKey: string, files: AppFiles): Promise<void> {
    const reason = AppRuntime.unsupportedReason();
    if (reason) {
      this.set({ status: 'unsupported', error: reason });
      return Promise.resolve();
    }
    return this.enqueue(async () => {
      try {
        const wc = await this.boot();
        if (this.workflowKey === workflowKey && this.mountedOnce) {
          await this.syncNow(files);
        } else {
          if (this.mountedOnce) {
            // A different app: drop the previous one's files (and any errors
            // it produced) before mounting this one.
            await wc.fs.rm('src', { recursive: true, force: true }).catch(() => {});
            await wc.fs.rm('public', { recursive: true, force: true }).catch(() => {});
          }
          const stubs = computeStubs({ ...DEFAULT_APP_FILES, ...files }, TEMPLATE_PATHS);
          await wc.mount(toFileSystemTree({ ...TEMPLATE_FILES, ...DEFAULT_APP_FILES, ...stubs, ...files }));
          this.workflowKey = workflowKey;
          this.mounted = { ...files };
          this.stubs = stubs;
          this.mountedOnce = true;
          this.compilerErrors = [];
          this.set({ errors: [], revision: this.state.revision + 1 });
        }
        if (!this.installed) await this.install(wc);
        if (!this.dev) await this.startDev(wc);
        else if (this.state.status !== 'ready' && this.state.url) this.set({ status: 'ready' });
      } catch (err) {
        const message = err instanceof Error ? err.message : String(err);
        this.set({ status: 'error', error: message });
        throw err;
      }
    });
  }

  private mountedOnce = false;
  private devRestarts = 0;

  private async install(wc: WebContainer) {
    this.set({ status: 'installing' });
    this.log('system', '$ npm install');
    const proc = await wc.spawn('npm', ['install', '--no-audit', '--no-fund', '--loglevel=error']);
    void proc.output.pipeTo(new WritableStream({ write: (chunk) => this.log('install', chunk) }));
    const code = await proc.exit;
    if (code !== 0) throw new Error(`npm install failed with exit code ${code}`);
    this.installed = true;
  }

  private async startDev(wc: WebContainer) {
    this.set({ status: 'starting' });
    this.log('system', '$ npm run dev');
    const proc = await wc.spawn('npm', ['run', 'dev']);
    this.dev = proc;
    void proc.output.pipeTo(
      new WritableStream({
        write: (chunk) => {
          const clean = chunk.replace(ANSI, '');
          const isError = /error|failed to/i.test(clean) && !/0 errors?/i.test(clean);
          this.log('dev', chunk, isError ? 'error' : 'info');
          if (/Internal server error|Pre-transform error|Failed to resolve import|Transform failed|SyntaxError/i.test(clean)) {
            this.pushError('build', clean);
          }
        },
      }),
    );
    void proc.exit.then((code) => {
      if (this.dev !== proc) return;
      this.dev = null;
      this.log('system', `Dev server exited (${code})`, code === 0 ? 'info' : 'error');
      // One automatic restart before surfacing an error the user has to act on.
      if (this.devRestarts < 1) {
        this.devRestarts++;
        this.log('system', 'Restarting dev server…');
        void this.enqueue(() => this.startDev(wc)).catch(() => {});
        return;
      }
      this.set({ status: 'error', error: `Dev server exited with code ${code}`, url: null });
    });
  }

  /**
   * Re-label the running app without remounting — the builder boots a blank
   * scratch app before the workflow exists, then adopts it once created.
   */
  adopt(workflowKey: string) {
    this.workflowKey = workflowKey;
  }

  get currentKey(): string | null {
    return this.workflowKey;
  }

  /** Restart Vite (e.g. after it crashed). */
  restart(): Promise<void> {
    return this.enqueue(async () => {
      const wc = this.wc;
      if (!wc) return;
      const old = this.dev;
      this.dev = null;
      old?.kill();
      this.set({ errors: [], url: null });
      await this.startDev(wc);
    });
  }

  /** Write changed files and remove deleted ones; Vite HMR picks them up. */
  sync(files: AppFiles): Promise<{ changed: string[]; removed: string[] }> {
    return this.enqueue(() => this.syncNow(files));
  }

  private async syncNow(files: AppFiles): Promise<{ changed: string[]; removed: string[] }> {
    const wc = this.wc;
    if (!wc) return { changed: [], removed: [] };
    const changed: string[] = [];
    const removed: string[] = [];

    // Stubs first, so a new App.tsx never resolves an import to nothing.
    const stubs = computeStubs({ ...DEFAULT_APP_FILES, ...files }, TEMPLATE_PATHS);
    for (const [path, contents] of Object.entries(stubs)) {
      if (this.stubs[path] === contents) continue;
      await ensureDir(wc, path);
      await wc.fs.writeFile(path, contents);
    }
    for (const path of Object.keys(this.stubs)) {
      if (!(path in stubs) && !(path in files)) await wc.fs.rm(path, { force: true });
    }
    this.stubs = stubs;

    for (const [path, contents] of Object.entries(files)) {
      if (this.mounted[path] === contents) continue;
      await ensureDir(wc, path);
      await wc.fs.writeFile(path, contents);
      changed.push(path);
    }
    for (const path of Object.keys(this.mounted)) {
      if (path in files || path in stubs) continue;
      // Deleting a starter file restores the template default rather than
      // leaving a dangling import in main.tsx.
      if (path in DEFAULT_APP_FILES) await wc.fs.writeFile(path, DEFAULT_APP_FILES[path]);
      else await wc.fs.rm(path, { force: true });
      removed.push(path);
    }
    this.mounted = { ...files };
    if (changed.length || removed.length) {
      // Fresh code, fresh slate: old errors are probably fixed by this write.
      this.compilerErrors = [];
      this.set({ errors: [], revision: this.state.revision + 1 });
      this.log('system', `Synced ${[...changed, ...removed].join(', ')}`);
    }
    return { changed, removed };
  }
}

async function ensureDir(wc: WebContainer, path: string) {
  const dir = path.split('/').slice(0, -1).join('/');
  if (dir) await wc.fs.mkdir(dir, { recursive: true });
}

/** Flat `{ 'src/a/b.ts': '…' }` → nested WebContainer tree. */
export function toFileSystemTree(files: Record<string, string>): FileSystemTree {
  const tree: FileSystemTree = {};
  for (const [path, contents] of Object.entries(files)) {
    const parts = path.split('/');
    let node = tree;
    for (const dir of parts.slice(0, -1)) {
      const existing = node[dir];
      if (!existing || !('directory' in existing)) node[dir] = { directory: {} };
      node = (node[dir] as { directory: FileSystemTree }).directory;
    }
    node[parts[parts.length - 1]] = { file: { contents } };
  }
  return tree;
}

let runtime: AppRuntime | null = null;

export function getAppRuntime(): AppRuntime {
  if (!runtime) runtime = new AppRuntime();
  return runtime;
}

export type { AppRuntime };
export const unsupportedReason = () => AppRuntime.unsupportedReason();
