import { mkdirSync, mkdtempSync, readdirSync, readFileSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import path from 'node:path';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { loadEvalPack, resolveEvalPack, storedOrgId } from './pack';

let cwd: string;
beforeEach(() => {
  cwd = mkdtempSync(path.join(tmpdir(), 'eval-pack-test-'));
  for (const name of ['acme', 'other', 'example']) mkdirSync(path.join(cwd, 'packs', name, 'evals', 'cases'), { recursive: true });
  mkdirSync(path.join(cwd, 'packs', 'no-evals'), { recursive: true });
});
afterEach(() => rmSync(cwd, { recursive: true, force: true }));

describe('resolveEvalPack', () => {
  it('runs packs/acme/evals self-contained, against its own baseline', () => {
    const pack = resolveEvalPack({ EVAL_PACK: 'acme', ORG_CONFIG_PACK: 'example' }, undefined);
    expect(pack).toMatchObject({
      label: 'packs/acme/evals',
      include: 'packs/acme/evals/cases/**/*.eval.ts',
      selfContained: true,
      baselinePath: path.join(process.cwd(), 'packs/acme/evals/baseline.json'),
    });
    expect(readdirSync(path.join(pack.dir, 'cases')).filter((f) => f.endsWith('.eval.ts')).sort()).toEqual(['analytics.eval.ts', 'dashboard.eval.ts']);
  });

  it('takes EVAL_PACK over ORG_CONFIG_PACK over the stored org id', () => {
    expect(resolveEvalPack({ EVAL_PACK: 'acme', ORG_CONFIG_PACK: 'other' }, 'example', cwd)).toMatchObject({
      dir: path.join(cwd, 'packs/acme/evals'),
      source: 'EVAL_PACK',
      include: 'packs/acme/evals/cases/**/*.eval.ts',
    });
    expect(resolveEvalPack({ ORG_CONFIG_PACK: 'other' }, 'example', cwd)).toMatchObject({ label: 'packs/other/evals', source: 'ORG_CONFIG_PACK' });
    expect(resolveEvalPack({}, 'example', cwd)).toMatchObject({ label: 'packs/example/evals', source: 'stored org config' });
  });

  it('treats blank variables as unset', () => {
    expect(resolveEvalPack({ EVAL_PACK: ' ', ORG_CONFIG_PACK: '' }, 'acme', cwd).source).toBe('stored org config');
    expect(resolveEvalPack({ EVAL_PACK: ' acme ' }, undefined, cwd).label).toBe('packs/acme/evals');
  });

  it('throws when nothing names a pack, rather than running no cases', () => {
    expect(() => resolveEvalPack({}, undefined, cwd)).toThrow(/No eval pack: set EVAL_PACK/);
  });

  it('throws when the chosen pack has no evals directory, naming where the choice came from', () => {
    expect(() => resolveEvalPack({ EVAL_PACK: 'no-evals' }, undefined, cwd)).toThrow('[eval] EVAL_PACK=no-evals: no eval pack at packs/no-evals/evals');
    expect(() => resolveEvalPack({ ORG_CONFIG_PACK: 'missing' }, undefined, cwd)).toThrow('ORG_CONFIG_PACK=missing: no eval pack');
    expect(() => resolveEvalPack({}, 'default', cwd)).toThrow('The stored org config\'s org.id "default": no eval pack at packs/default/evals');
  });

  it('takes a path inside the app, and refuses one outside it', () => {
    mkdirSync(path.join(cwd, 'custom', 'my-pack', 'evals'), { recursive: true });
    expect(resolveEvalPack({ EVAL_PACK: './custom/my-pack' }, undefined, cwd)).toMatchObject({
      dir: path.join(cwd, 'custom/my-pack/evals'),
      include: 'custom/my-pack/evals/cases/**/*.eval.ts',
    });
    const outside = mkdtempSync(path.join(tmpdir(), 'eval-pack-outside-'));
    try {
      mkdirSync(path.join(outside, 'evals'));
      expect(() => resolveEvalPack({ EVAL_PACK: outside }, undefined, cwd)).toThrow(/must live inside the app/);
      expect(() => resolveEvalPack({ ORG_CONFIG_PACK: path.relative(cwd, outside) }, undefined, cwd)).toThrow(/must live inside the app/);
    } finally {
      rmSync(outside, { recursive: true, force: true });
    }
  });
});

describe('resolveEvalPack: QN_PACKS_DIR', () => {
  it('takes a pack name from the packs directory, outside the app too, with an absolute include', () => {
    const root = mkdtempSync(path.join(tmpdir(), 'eval-packs-dir-'));
    try {
      mkdirSync(path.join(root, 'globex', 'evals', 'cases'), { recursive: true });
      expect(resolveEvalPack({ EVAL_PACK: 'globex', QN_PACKS_DIR: root }, undefined, cwd)).toEqual({
        dir: path.join(root, 'globex/evals'),
        label: path.join(root, 'globex/evals'),
        source: 'EVAL_PACK',
        include: `${path.join(root, 'globex/evals').split(path.sep).join('/')}/cases/**/*.eval.ts`,
        selfContained: false,
        baselinePath: path.join(root, 'globex/evals/baseline.json'),
        routingBaselinePath: path.join(root, 'globex/evals/routing-baseline.json'),
      });
      expect(resolveEvalPack({ QN_PACKS_DIR: root }, 'globex', cwd).source).toBe('stored org config');
      // The repo's packs/ is no longer where names resolve.
      expect(() => resolveEvalPack({ EVAL_PACK: 'acme', QN_PACKS_DIR: root }, undefined, cwd)).toThrow(`no eval pack at ${path.join(root, 'acme/evals')}`);
    } finally {
      rmSync(root, { recursive: true, force: true });
    }
  });

  it('still refuses a path outside the app', () => {
    const outside = mkdtempSync(path.join(tmpdir(), 'eval-pack-outside-'));
    try {
      mkdirSync(path.join(outside, 'evals'));
      expect(() => resolveEvalPack({ EVAL_PACK: outside, QN_PACKS_DIR: path.dirname(outside) }, undefined, cwd)).toThrow(/must live inside the app/);
    } finally {
      rmSync(outside, { recursive: true, force: true });
    }
  });

  it('resolves relative to the app root', () => {
    mkdirSync(path.join(cwd, 'org-packs', 'globex', 'evals'), { recursive: true });
    expect(resolveEvalPack({ EVAL_PACK: 'globex', QN_PACKS_DIR: 'org-packs' }, undefined, cwd)).toMatchObject({
      dir: path.join(cwd, 'org-packs/globex/evals'),
      include: 'org-packs/globex/evals/cases/**/*.eval.ts',
    });
  });
});

describe('resolveEvalPack: evals/pack.json', () => {
  const writeManifest = (text: string) => writeFileSync(path.join(cwd, 'packs/other/evals/pack.json'), text);

  it('is optional: without it a pack is not self-contained, and its baselines are still in the pack', () => {
    const pack = resolveEvalPack({ EVAL_PACK: 'other' }, undefined, cwd);
    expect(pack.selfContained).toBe(false);
    expect(pack.baselinePath).toBe(path.join(cwd, 'packs/other/evals/baseline.json'));
    expect(pack.routingBaselinePath).toBe(path.join(cwd, 'packs/other/evals/routing-baseline.json'));
  });

  it('makes a pack self-contained, with its baseline in the pack', () => {
    writeManifest('{ "selfContained": true }');
    expect(resolveEvalPack({ EVAL_PACK: 'other' }, undefined, cwd)).toMatchObject({
      selfContained: true,
      baselinePath: path.join(cwd, 'packs/other/evals/baseline.json'),
    });
  });

  it('refuses an unknown key, naming the file', () => {
    writeManifest('{ "selfcontained": true }');
    expect(() => resolveEvalPack({ EVAL_PACK: 'other' }, undefined, cwd)).toThrow(/^\[eval\] packs\/other\/evals\/pack\.json: /);
  });

  it('refuses a value of the wrong type, naming the file and the key', () => {
    writeManifest('{ "selfContained": "yes" }');
    expect(() => resolveEvalPack({ EVAL_PACK: 'other' }, undefined, cwd)).toThrow(/^\[eval\] packs\/other\/evals\/pack\.json: selfContained: /);
  });

  it('refuses a file that is not JSON', () => {
    writeManifest('selfContained: true');
    expect(() => resolveEvalPack({ EVAL_PACK: 'other' }, undefined, cwd)).toThrow('[eval] packs/other/evals/pack.json is not JSON');
  });
});

describe('storedOrgId', () => {
  it('reads org.id from the stored org.yaml', () => {
    const orgYaml = readFileSync(path.join(process.cwd(), 'packs/acme/org.yaml'), 'utf8');
    expect(storedOrgId({ orgYaml, schemaVersion: 1 })).toBe('acme');
    expect(storedOrgId({ orgYaml: 'org:\n  id: example\n', schemaVersion: 1 })).toBe('example');
  });

  it('is read even when another section of the version is invalid', () => {
    expect(storedOrgId({ orgYaml: 'org:\n  id: acme\nbranding:\n  productName: 42\n  nope: true\n', schemaVersion: 1 })).toBe('acme');
  });

  it('is undefined when the org section does not validate', () => {
    expect(storedOrgId({ orgYaml: 'org:\n  id: Not A Slug\n', schemaVersion: 1 })).toBeUndefined();
  });
});

describe('loadEvalPack', () => {
  it('does not read the database when an env var names the pack', async () => {
    const fetchLatest = vi.fn();
    await expect(loadEvalPack({ ORG_CONFIG_PACK: 'acme' }, cwd, fetchLatest)).resolves.toMatchObject({ source: 'ORG_CONFIG_PACK' });
    await expect(loadEvalPack({ EVAL_PACK: 'acme' }, cwd, fetchLatest)).resolves.toMatchObject({ source: 'EVAL_PACK' });
    expect(fetchLatest).not.toHaveBeenCalled();
  });

  it("falls back to the stored org config's org.id", async () => {
    const fetchLatest = vi.fn().mockResolvedValue({ orgYaml: 'org:\n  id: acme\n', schemaVersion: 1 });
    await expect(loadEvalPack({}, cwd, fetchLatest)).resolves.toMatchObject({ label: 'packs/acme/evals', source: 'stored org config' });
    expect(fetchLatest).toHaveBeenCalledOnce();
  });

  it('throws when nothing is saved, or the stored org section is invalid', async () => {
    await expect(loadEvalPack({}, cwd, async () => undefined)).rejects.toThrow(/No eval pack/);
    await expect(loadEvalPack({}, cwd, async () => ({ orgYaml: 'org: 42\n', schemaVersion: 1 }))).rejects.toThrow(/No eval pack/);
  });

  it('says why when the database cannot be read', async () => {
    const fetchLatest = async () => {
      throw new Error('connect ECONNREFUSED 127.0.0.1:5432');
    };
    await expect(loadEvalPack({}, cwd, fetchLatest)).rejects.toThrow(
      '[eval] No EVAL_PACK or ORG_CONFIG_PACK, and the stored org config could not be read: connect ECONNREFUSED 127.0.0.1:5432',
    );
  });
});
