import type { AppFiles } from './types';

export const MAX_APP_FILES = 60;
export const MAX_APP_FILE_BYTES = 120_000;
export const MAX_APP_TOTAL_BYTES = 800_000;

const ALLOWED_EXTENSIONS = ['.tsx', '.ts', '.jsx', '.js', '.css', '.json', '.md', '.svg'];

/**
 * Template-owned paths an app may never write. `package.json` and the build
 * configs fix the dependency set (install speed, no arbitrary packages);
 * `src/qn/` is the host bridge + UI kit; `src/main.tsx` wires the bridge up.
 */
const LOCKED_PREFIXES = ['src/qn/'];
const LOCKED_FILES = new Set([
  'package.json',
  'package-lock.json',
  'vite.config.js',
  'vite.config.ts',
  'tailwind.config.js',
  'postcss.config.js',
  'index.html',
  'src/main.tsx',
]);

/**
 * Normalizes an agent- or editor-supplied path and rejects anything outside
 * the editable surface. Returns the normalized path, or an error string.
 */
export function normalizeAppPath(raw: string): { path: string } | { error: string } {
  const path = raw.trim().replace(/\\/g, '/').replace(/^\.\//, '').replace(/^\/+/, '');
  if (!path) return { error: 'Path is empty' };
  if (path.split('/').some((seg) => seg === '..' || seg === '.' || seg === '')) {
    return { error: `Invalid path "${raw}"` };
  }
  if (!/^[A-Za-z0-9_\-./@]+$/.test(path)) {
    return { error: `Path "${raw}" has unsupported characters` };
  }
  if (!path.startsWith('src/') && !path.startsWith('public/')) {
    return { error: `Path "${raw}" must be under src/ or public/` };
  }
  if (LOCKED_FILES.has(path) || LOCKED_PREFIXES.some((p) => path.startsWith(p))) {
    return { error: `"${path}" is part of the locked app template and cannot be changed` };
  }
  if (!ALLOWED_EXTENSIONS.some((ext) => path.endsWith(ext))) {
    return { error: `"${path}" has an unsupported extension (allowed: ${ALLOWED_EXTENSIONS.join(', ')})` };
  }
  return { path };
}

export function isLockedAppPath(path: string): boolean {
  return LOCKED_FILES.has(path) || LOCKED_PREFIXES.some((p) => path.startsWith(p));
}

/**
 * Applies writes and deletes to an app's file map, enforcing path rules and
 * size limits. Pure: returns the next map or the first error.
 */
export function applyAppFileChanges(
  current: AppFiles,
  writes: Array<{ path: string; contents: string }>,
  deletes: string[] = [],
): { files: AppFiles; written: string[]; deleted: string[] } | { error: string } {
  const next: AppFiles = { ...current };
  const written: string[] = [];
  const deleted: string[] = [];

  for (const raw of deletes) {
    const norm = normalizeAppPath(raw);
    if ('error' in norm) return norm;
    if (norm.path in next) {
      delete next[norm.path];
      deleted.push(norm.path);
    }
  }

  for (const w of writes) {
    const norm = normalizeAppPath(w.path);
    if ('error' in norm) return norm;
    if (typeof w.contents !== 'string') return { error: `Contents for "${norm.path}" must be a string` };
    const bytes = byteLength(w.contents);
    if (bytes > MAX_APP_FILE_BYTES) {
      return { error: `"${norm.path}" is ${bytes} bytes; the limit is ${MAX_APP_FILE_BYTES}. Split it into smaller components.` };
    }
    next[norm.path] = w.contents;
    written.push(norm.path);
  }

  const paths = Object.keys(next);
  if (paths.length > MAX_APP_FILES) {
    return { error: `An app can have at most ${MAX_APP_FILES} files (would have ${paths.length})` };
  }
  const total = paths.reduce((sum, p) => sum + byteLength(next[p]), 0);
  if (total > MAX_APP_TOTAL_BYTES) {
    return { error: `App would be ${total} bytes; the limit is ${MAX_APP_TOTAL_BYTES}` };
  }

  return { files: next, written, deleted };
}

function byteLength(s: string): number {
  return new TextEncoder().encode(s).length;
}
