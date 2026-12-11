import { mkdirSync, mkdtempSync, rmSync } from 'node:fs';
import path from 'node:path';
import { loadConfigFromFile } from 'vite';
import { afterEach, describe, expect, it, vi } from 'vitest';

/**
 * `npm run eval` (the nightly CronJob) starts by loading vitest.eval.config.ts.
 * Vite bundles that file and everything it imports before the "@/" alias
 * exists, so one "@/" import anywhere in that chain (evals/harness/pack.ts →
 * src/lib/org-config/loader.ts → …) fails the whole run before any case
 * starts, and before the Slack report or its "no results" alert. This loads
 * the config the same way.
 */
describe('vitest.eval.config.ts', () => {
  afterEach(() => vi.unstubAllEnvs());

  it.each(['acme'])('loads, as Vite does, for the %s pack', async (name) => {
    // EVAL_PACK picks the pack without reading the database.
    vi.stubEnv('EVAL_PACK', name);
    vi.spyOn(console, 'log').mockImplementation(() => {});
    const loaded = await loadConfigFromFile({ command: 'serve', mode: 'test' }, 'vitest.eval.config.ts', process.cwd(), 'silent');
    expect(loaded?.config.test?.include).toEqual([`packs/${name}/evals/cases/**/*.eval.ts`]);
    expect(loaded?.config.plugins).toEqual([]);
  });

  it('remaps the imports of a pack in the app at another depth than packs/<name>', async () => {
    const root = mkdtempSync(path.join(process.cwd(), '.eval-packs-test-'));
    try {
      mkdirSync(path.join(root, 'config', 'packs', 'globex', 'evals', 'cases'), { recursive: true });
      vi.stubEnv('EVAL_PACK', 'globex');
      vi.stubEnv('QN_PACKS_DIR', path.relative(process.cwd(), path.join(root, 'config', 'packs')));
      // The connectors compile from the same packs directory, and globex has none.
      vi.stubEnv('CONNECTOR_PACK', 'none');
      vi.spyOn(console, 'log').mockImplementation(() => {});
      const loaded = await loadConfigFromFile({ command: 'serve', mode: 'test' }, 'vitest.eval.config.ts', process.cwd(), 'silent');
      expect(loaded?.config.test?.include).toEqual([`${path.relative(process.cwd(), root)}/config/packs/globex/evals/cases/**/*.eval.ts`]);
      expect(loaded?.config.plugins?.flat().map((p) => p && 'name' in p && p.name)).toEqual(['eval-pack-outside-app']);
    } finally {
      rmSync(root, { recursive: true, force: true });
    }
  });
});
