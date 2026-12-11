import { mkdirSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { afterAll, describe, expect, it } from 'vitest';
import { connectorPackFiles, connectorPacksRoot, externalsFromAppRoot } from '../../../../connector-pack.mjs';
import { packsRoot } from '../../org-config/pack';

// connector-pack.mjs picks the pack connectors at build time; the YAML is found
// at runtime by packsRoot (src/lib/org-config/pack.ts). Both must name the same
// packs directory, or a build compiles one pack's connectors and serves another's config.

const tmp = mkdtempSync(path.join(tmpdir(), 'connector-pack-'));
const app = path.join(tmp, 'app');
const outside = path.join(tmp, 'outside');
function pack(root: string, name: string) {
  const dir = path.join(root, name, 'connectors');
  mkdirSync(dir, { recursive: true });
  writeFileSync(path.join(dir, 'index.ts'), '');
  writeFileSync(path.join(dir, 'prompts.ts'), '');
  writeFileSync(path.join(dir, 'config.ts'), '');
  return dir;
}
const inApp = pack(path.join(app, 'packs'), 'org');
const external = pack(outside, 'org');
afterAll(() => rmSync(tmp, { recursive: true, force: true }));

describe('connectorPacksRoot', () => {
  it.each([undefined, '  ', '/srv/packs', ' /srv/packs/ ', 'org-packs', '../shared/packs'])('resolves QN_PACKS_DIR=%s like packsRoot', (dir) => {
    const env = { QN_PACKS_DIR: dir };
    expect(connectorPacksRoot(env, app)).toBe(packsRoot(env, app));
  });
});

describe('connectorPackFiles', () => {
  it('reads packs/<name>/connectors in the app root while QN_PACKS_DIR is unset', () => {
    expect(connectorPackFiles({ CONNECTOR_PACK: 'org' }, app)).toEqual({
      connectors: path.join(inApp, 'index.ts'),
      prompts: path.join(inApp, 'prompts.ts'),
      config: path.join(inApp, 'config.ts'),
      external: false,
    });
  });

  it('reads <QN_PACKS_DIR>/<name>/connectors, flagged external outside the app root', () => {
    expect(connectorPackFiles({ CONNECTOR_PACK: 'org', QN_PACKS_DIR: outside }, app)).toEqual({
      connectors: path.join(external, 'index.ts'),
      prompts: path.join(external, 'prompts.ts'),
      config: path.join(external, 'config.ts'),
      external: true,
    });
  });

  it('is not external for a packs directory inside the app root', () => {
    expect(connectorPackFiles({ CONNECTOR_PACK: 'org', QN_PACKS_DIR: 'packs' }, app).external).toBe(false);
  });

  it('compiles in no pack for CONNECTOR_PACK=none, whatever QN_PACKS_DIR says', () => {
    const files = connectorPackFiles({ CONNECTOR_PACK: 'none', QN_PACKS_DIR: outside }, app);
    expect(files.connectors).toBe(path.join(app, 'src/lib/agent/connectors/no-pack.ts'));
    expect(files.config).toBe(files.connectors);
    expect(files.external).toBe(false);
  });

  it.each(['../org', 'Org', '/etc'])('refuses CONNECTOR_PACK=%s, which is not a pack name', (name) => {
    expect(() => connectorPackFiles({ CONNECTOR_PACK: name }, app)).toThrow('not a pack name under the packs directory');
  });

  it('names the missing file for a pack without connectors', () => {
    expect(() => connectorPackFiles({ CONNECTOR_PACK: 'org', QN_PACKS_DIR: tmp }, app)).toThrow(`no ${path.join(tmp, 'org', 'connectors', 'index.ts')}`);
  });

  it.each([undefined, '', '  '])('compiles in no pack with CONNECTOR_PACK=%j, whatever QN_PACKS_DIR holds', (name) => {
    expect(connectorPackFiles({ CONNECTOR_PACK: name, QN_PACKS_DIR: outside }, app)).toEqual(connectorPackFiles({ CONNECTOR_PACK: 'none' }, app));
  });

  // next build (builder) and vitest (eval) both load connector-pack.mjs, and .env* stays
  // out of the build context, so a --build-arg is the only way to name a pack in CONNECTOR_PACK.
  it.each(['builder', 'eval'])('takes CONNECTOR_PACK as a build arg in the %s stage', (name) => {
    const dockerfile = readFileSync(fileURLToPath(new URL('../../../../Dockerfile', import.meta.url)), 'utf8');
    expect(dockerfile).toMatch(/^ARG CONNECTOR_PACK=$/m);
    const stage = dockerfile.split(`FROM base AS ${name}\n`)[1].split('\nFROM ')[0];
    expect(stage).toContain('ARG CONNECTOR_PACK\nENV CONNECTOR_PACK=${CONNECTOR_PACK}\n');
  });
});

describe('externalsFromAppRoot', () => {
  const seen = (data: { context: string; request: string }) => {
    let got: unknown;
    const [wrapped, plain] = externalsFromAppRoot([(d: unknown) => { got = d; return 'ok'; }, 'pg'], app) as [(d: unknown) => unknown, unknown];
    expect(plain).toBe('pg');
    expect(wrapped(data)).toBe('ok');
    return got;
  };

  it('resolves a bare request from a pack outside the app root as the app root would', () => {
    expect(seen({ context: external, request: 'pg' })).toEqual({ context: app, request: 'pg' });
  });

  it.each([
    ['a relative request from outside the root', external, './prompts'],
    ['an absolute request from outside the root', external, path.join(external, 'prompts.ts')],
    ['a bare request from inside the root', inApp, 'pg'],
  ])('leaves %s alone', (_, context, request) => {
    expect(seen({ context, request })).toEqual({ context, request });
  });
});

describe('next.config', () => {
  it('keeps the webpack build worker its webpack() hook would turn off', async () => {
    const { default: nextConfig } = await import('../../../../next.config');
    expect(typeof nextConfig.webpack).toBe('function');
    expect(nextConfig.experimental?.webpackBuildWorker).toBe(true);
  });
});
