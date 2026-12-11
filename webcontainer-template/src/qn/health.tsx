import React, { useEffect, useState } from 'react';
import { toJpeg } from 'html-to-image';
import { post } from './bridge';

/**
 * "Last good state" + health reporting.
 *
 * While the builder is writing files, half-finished code is expected. The
 * preview should keep showing the last version that worked rather than
 * flashing errors, and only surface an error if the app is still broken once
 * the build is over. Three pieces:
 *
 * 1. Snapshot: after each settled, error-free render we keep a static copy of
 *    the page (memory + sessionStorage, so it survives a reload).
 * 2. Build state: the host tells us when a build is running. During one, a
 *    render error or an unloadable App shows the snapshot with an "Updating…"
 *    tag instead of an error.
 * 3. Health check: when the host says the build is over (and after any file
 *    change outside a build), we ask the dev server to compile every app file
 *    and report whether anything is broken. The host shows the error — and
 *    this app shows its real error screen — only then.
 */

const SNAPSHOT_KEY = 'qn:last-good-html';
const MAX_SNAPSHOT = 1_500_000;

let snapshot: string | null = null;
try {
  snapshot = sessionStorage.getItem(SNAPSHOT_KEY);
} catch {
  // Storage blocked: in-memory only.
}

let building = false;
let renderError: Error | null = null;
const listeners = new Set<() => void>();
const notify = () => listeners.forEach((fn) => fn());

export function isBuilding(): boolean {
  return building;
}

export function getSnapshot(): string | null {
  return snapshot;
}

export function onHealthChange(fn: () => void): () => void {
  listeners.add(fn);
  return () => listeners.delete(fn);
}

export function setRenderError(error: Error | null) {
  renderError = error;
  notify();
}

/** Called by the bridge when the host reports build state. */
export function setBuilding(active: boolean, files: string[], thumbnail = false) {
  building = active;
  notify();
  if (!active) {
    void checkHealth(files).then((ok) => {
      if (ok && thumbnail) void captureThumbnail();
    });
  }
}

const THUMB_W = 640;
const THUMB_H = 360;
const MAX_THUMB = 240_000;

/**
 * Wait until the page shows real content: no skeletons or build placeholders
 * (queries still loading) and no DOM changes for a moment (charts animating).
 * Gives up after 25s rather than store a half-loaded card.
 */
async function settled(): Promise<boolean> {
  const root = document.getElementById('root');
  if (!root) return false;
  let lastChange = Date.now();
  const mo = new MutationObserver(() => (lastChange = Date.now()));
  mo.observe(root, { childList: true, subtree: true, characterData: true, attributes: true });
  try {
    const deadline = Date.now() + 25_000;
    while (Date.now() < deadline) {
      await new Promise((r) => setTimeout(r, 500));
      const loading = root.querySelector('.animate-shimmer, .animate-pulse, [data-qn-placeholder], [data-qn-snapshot]');
      if (!loading && Date.now() - lastChange > 1500) return true;
    }
    return false;
  } finally {
    mo.disconnect();
  }
}

/**
 * Render the top of the page to a 640×360 JPEG (same 16:9 crop as dashboard
 * cards) and hand it to the host, which stores it for the Apps list. Waits a
 * beat so queries resolve and charts finish animating.
 */
async function captureThumbnail() {
  if (!(await settled())) return;
  const root = document.getElementById('root');
  if (!root || renderError || root.querySelector('[data-qn-snapshot]')) return;
  try {
    const width = Math.max(root.clientWidth, 960);
    const full = await toJpeg(root, {
      quality: 0.92,
      pixelRatio: 1,
      width,
      height: Math.round((width * THUMB_H) / THUMB_W),
      backgroundColor: getComputedStyle(document.body).backgroundColor,
      style: { width: width + 'px' },
    });
    const img = new Image();
    img.src = full;
    await img.decode();
    const canvas = document.createElement('canvas');
    canvas.width = THUMB_W;
    canvas.height = THUMB_H;
    canvas.getContext('2d')!.drawImage(img, 0, 0, THUMB_W, THUMB_H);
    for (const q of [0.82, 0.7, 0.55]) {
      const dataUrl = canvas.toDataURL('image/jpeg', q);
      if (dataUrl.length <= MAX_THUMB) {
        post({ kind: 'thumbnail', dataUrl });
        return;
      }
    }
  } catch {
    // Best-effort: the card falls back to an icon.
  }
}

/** Take a snapshot of #root if the page is in a good state. */
function capture() {
  if (renderError) return;
  const root = document.getElementById('root');
  if (!root || root.querySelector('[data-qn-snapshot]')) return;
  const html = root.innerHTML;
  if (!html || html.length > MAX_SNAPSHOT) return;
  snapshot = html;
  try {
    sessionStorage.setItem(SNAPSHOT_KEY, html);
  } catch {
    // Quota: keep the in-memory copy.
  }
}

let captureTimer: ReturnType<typeof setTimeout> | undefined;
if (typeof window !== 'undefined') {
  const start = () => {
    const root = document.getElementById('root');
    if (!root) return;
    // Settled = no DOM changes for a moment (charts animate, queries resolve).
    new MutationObserver(() => {
      clearTimeout(captureTimer);
      captureTimer = setTimeout(capture, 900);
    }).observe(root, { childList: true, subtree: true, characterData: true, attributes: true });
  };
  if (document.readyState === 'loading') document.addEventListener('DOMContentLoaded', start);
  else start();
}

/** Compile every app file through the dev server; report the first failure. */
export async function checkHealth(files: string[]) {
  const problems: string[] = [];
  await Promise.all(
    files
      .filter((f) => /\.(tsx?|jsx?|css)$/.test(f))
      .map(async (f) => {
        try {
          const res = await fetch('/' + f + '?qn-health=' + Date.now(), { cache: 'no-store' });
          if (!res.ok) {
            const body = (await res.text())
              .replace(/<script[\s\S]*?<\/script>/gi, ' ')
              .replace(/<style[\s\S]*?<\/style>/gi, ' ')
              .replace(/<[^>]+>/g, ' ')
              .replace(/\s+/g, ' ')
              .trim();
            problems.push(`${f}: ${body.slice(0, 600) || 'failed to compile (' + res.status + ')'}`);
          }
        } catch (e) {
          problems.push(`${f}: ${(e as Error).message}`);
        }
      }),
  );
  // A file that fails to compile also makes App fail to import; that generic
  // "failed to fetch dynamically imported module" adds nothing, so a render
  // error is only reported when every file compiles.
  if (renderError && problems.length === 0) problems.push(`Render error: ${renderError.message}`);
  post({ kind: 'health', ok: problems.length === 0, error: problems.join('\n\n').slice(0, 6000) });
  return problems.length === 0;
}

/** The last good render, frozen, with an "Updating…" tag. */
export function SnapshotView() {
  const html = snapshot;
  return (
    <div data-qn-snapshot className="relative">
      {html ? (
        // `inert` (not in React 18's types): the frozen copy isn't interactive.
        <div {...({ inert: '' } as Record<string, string>)} aria-hidden dangerouslySetInnerHTML={{ __html: html }} />
      ) : (
        <div className="grid min-h-screen place-items-center text-sm text-muted-foreground">Updating…</div>
      )}
      <div className="pointer-events-none fixed right-3 top-3 z-50 inline-flex items-center gap-1.5 rounded-md border bg-background/90 px-2 py-1 text-xs text-muted-foreground shadow-sm backdrop-blur">
        <span className="h-1.5 w-1.5 animate-pulse rounded-full bg-blue-500" />
        Updating…
      </div>
    </div>
  );
}

/** Re-render when build state or render-error state changes. */
export function useHealth() {
  const [, force] = useState(0);
  useEffect(() => onHealthChange(() => force((n) => n + 1)), []);
  return { building, renderError };
}
