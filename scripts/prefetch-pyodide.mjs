// Download the Pyodide wheels execute_python needs into a cache directory so
// the production image never fetches from the CDN at request time, then import
// every package from that cache as a smoke test: a missing or broken wheel
// fails the image build instead of a user's run.
//
//   node scripts/prefetch-pyodide.mjs <cache-dir>
import { loadPyodide } from 'pyodide';
import { createRequire } from 'node:module';
import path from 'node:path';
import { fileURLToPath } from 'node:url';

// Same lists the runtime loads (src/lib/python/runner.ts): the default worker's,
// and the paper worker's plotting packages, so the image always carries every
// wheel a worker will ask for.
const require = createRequire(import.meta.url);
const PACKAGES = [...require('../src/lib/python/packages.json'), ...require('../src/lib/python/plot-packages.json')];
// Distribution name -> import name, where they differ.
const IMPORT_NAMES = { 'scikit-learn': 'sklearn' };

export const LOAD_ATTEMPTS = 3;
export const RETRY_BASE_DELAY_MS = 2000;

/**
 * Packages from `names` and their dependencies (per the Pyodide lockfile) that
 * are not loaded yet, as lockfile names.
 */
export function unloadedPackages(names, lockfile, loadedPackages) {
  const unloaded = [];
  const seen = new Set();
  const pending = [...names];
  for (let name = pending.pop(); name !== undefined; name = pending.pop()) {
    if (seen.has(name)) continue;
    seen.add(name);
    const pkg = lockfile.packages[name];
    if (!pkg) throw new Error(`No package named ${name} in the Pyodide lockfile`);
    if (!(pkg.name in loadedPackages)) unloaded.push(name);
    pending.push(...pkg.depends);
  }
  return unloaded.sort();
}

/**
 * Pyodide's loadPackage resolves even when a wheel fails to download: it only
 * logs "Failed to load <pkg>" and the error. So after each attempt, ask which
 * packages are still missing and load just those again, with backoff. A retry
 * refetches nothing that already loaded: loadPackage skips loaded packages, and
 * reads wheels already in the package cache dir from disk.
 */
export async function loadPackagesWithRetry(
  load,
  missing,
  { attempts = LOAD_ATTEMPTS, baseDelayMs = RETRY_BASE_DELAY_MS, sleep = (ms) => new Promise((r) => setTimeout(r, ms)), log = console.warn } = {},
) {
  let pending = missing();
  for (let attempt = 1; pending.length > 0; attempt++) {
    if (attempt > attempts) {
      throw new Error(`Failed to load ${pending.join(', ')} after ${attempts} attempts`);
    }
    if (attempt > 1) {
      const delay = baseDelayMs * 2 ** (attempt - 2);
      log(`Retrying ${pending.join(', ')} in ${delay}ms (attempt ${attempt} of ${attempts})`);
      await sleep(delay);
    }
    await load(pending);
    pending = missing();
  }
}

async function main(cacheDir) {
  const started = Date.now();
  const py = await loadPyodide({ packageCacheDir: cacheDir });
  await loadPackagesWithRetry(
    (names) => py.loadPackage(names),
    () => unloadedPackages(PACKAGES, py.lockfile, py.loadedPackages),
  );
  const versions = py.runPython(`
import importlib, json
json.dumps({name: importlib.import_module(name).__version__ for name in ${JSON.stringify(PACKAGES.map((p) => IMPORT_NAMES[p] ?? p))}})
`);
  console.log(`pyodide packages cached in ${cacheDir} (${Date.now() - started}ms): ${versions}`);
}

const isMain = process.argv[1] && path.resolve(process.argv[1]) === fileURLToPath(import.meta.url);
if (isMain) {
  const cacheDir = process.argv[2];
  if (!cacheDir) {
    console.error('usage: node scripts/prefetch-pyodide.mjs <cache-dir>');
    process.exit(2);
  }
  try {
    await main(cacheDir);
    process.exit(0);
  } catch (error) {
    console.error('Pyodide prefetch failed:', error);
    process.exit(1);
  }
}
