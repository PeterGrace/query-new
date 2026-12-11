import { createRequire } from 'node:module';
import { describe, expect, it, vi } from 'vitest';
import { loadPackagesWithRetry, unloadedPackages } from '../../../scripts/prefetch-pyodide.mjs';
import DEFAULT_PACKAGES from './packages.json';

const lockfile = {
  packages: {
    pandas: { name: 'pandas', depends: ['numpy', 'pytz'] },
    numpy: { name: 'numpy', depends: [] },
    pytz: { name: 'pytz', depends: [] },
    'scikit-learn': { name: 'scikit-learn', depends: ['numpy'] },
  },
};

// A fake loadPackage that, like Pyodide's, resolves even when a wheel fails.
function fakePyodide(failures: Record<string, number>) {
  const loadedPackages: Record<string, string> = {};
  const load = vi.fn(async (names: string[]) => {
    for (const name of names) {
      if ((failures[name] ?? 0) > 0) failures[name]--;
      else loadedPackages[name] = 'default channel';
    }
  });
  const missing = () => unloadedPackages(['pandas', 'scikit-learn'], lockfile, loadedPackages);
  return { load, missing };
}

describe('unloadedPackages', () => {
  it('lists the packages and their dependencies that are not loaded', () => {
    expect(unloadedPackages(['pandas', 'scikit-learn'], lockfile, {})).toEqual(['numpy', 'pandas', 'pytz', 'scikit-learn']);
    expect(unloadedPackages(['pandas', 'scikit-learn'], lockfile, { numpy: 'x', pandas: 'x' })).toEqual(['pytz', 'scikit-learn']);
  });

  it('checks a package by its name, which can differ from its lockfile key', () => {
    const keyed = { packages: { bottleneck: { name: 'Bottleneck', depends: [] } } };
    expect(unloadedPackages(['bottleneck'], keyed, {})).toEqual(['bottleneck']);
    expect(unloadedPackages(['bottleneck'], keyed, { Bottleneck: 'default channel' })).toEqual([]);
  });

  it('rejects a package the lockfile does not know', () => {
    expect(() => unloadedPackages(['nope'], lockfile, {})).toThrow('No package named nope');
  });

  it('resolves every runtime package in the bundled Pyodide lockfile', () => {
    const real = createRequire(import.meta.url)('pyodide/pyodide-lock.json');
    const unloaded = unloadedPackages(DEFAULT_PACKAGES, real, {});
    expect(unloaded).toEqual(expect.arrayContaining(DEFAULT_PACKAGES));
    expect(unloaded.length).toBeGreaterThan(DEFAULT_PACKAGES.length);
  });
});

describe('loadPackagesWithRetry', () => {
  it('loads once when every wheel loads', async () => {
    const { load, missing } = fakePyodide({});
    const sleep = vi.fn(async () => {});
    await loadPackagesWithRetry(load, missing, { sleep, log: () => {} });
    expect(load.mock.calls).toEqual([[['numpy', 'pandas', 'pytz', 'scikit-learn']]]);
    expect(sleep).not.toHaveBeenCalled();
  });

  it('retries only the wheel that failed, after a backoff', async () => {
    const { load, missing } = fakePyodide({ pandas: 1 });
    const sleep = vi.fn(async () => {});
    await loadPackagesWithRetry(load, missing, { sleep, log: () => {} });
    expect(load.mock.calls).toEqual([[['numpy', 'pandas', 'pytz', 'scikit-learn']], [['pandas']]]);
    expect(sleep.mock.calls).toEqual([[2000]]);
  });

  it('fails after three attempts, naming what is still missing', async () => {
    const { load, missing } = fakePyodide({ pandas: 5, pytz: 1 });
    const sleep = vi.fn(async () => {});
    await expect(loadPackagesWithRetry(load, missing, { sleep, log: () => {} })).rejects.toThrow(
      'Failed to load pandas after 3 attempts',
    );
    expect(load.mock.calls).toEqual([[['numpy', 'pandas', 'pytz', 'scikit-learn']], [['pandas', 'pytz']], [['pandas']]]);
    expect(sleep.mock.calls).toEqual([[2000], [4000]]);
  });
});
