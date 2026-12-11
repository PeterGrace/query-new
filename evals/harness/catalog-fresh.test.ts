import { existsSync, readFileSync } from 'node:fs';
import { describe, expect, it } from 'vitest';
import { readRepoCatalog, repoCatalogPath } from '@/lib/evals/catalog';
import { catalogJson, generateCatalog, packsWithEvals } from './catalog-gen';

/**
 * The committed packs/<pack>/evals/catalog.json is what the Evals page shows,
 * and its hashes are what UI overrides are keyed to. Regenerating it runs the
 * pack's case files in collect mode, so this also checks every entry's hash is
 * evalCaseHash of the case the harness runs.
 */
describe('repo eval catalogs', () => {
  it('lists every pack with eval cases', () => {
    expect(packsWithEvals()).toEqual(expect.arrayContaining(['acme']));
  });

  it.concurrent.each(packsWithEvals())('packs/%s/evals/catalog.json is up to date', async (pack) => {
    const file = repoCatalogPath(pack);
    const committed = existsSync(file) ? readFileSync(file, 'utf8') : '(missing)';
    const fresh = catalogJson(await generateCatalog(pack));
    expect(committed, `packs/${pack}/evals/catalog.json is stale: run npm run eval:catalog`).toBe(fresh);
    expect(readRepoCatalog(pack)?.pack).toBe(pack);
  }, 120_000);
});
