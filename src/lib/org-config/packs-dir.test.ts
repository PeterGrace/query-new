import { cpSync, mkdtempSync, readdirSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import path from 'node:path';
import { afterAll, afterEach, beforeAll, describe, expect, it, vi } from 'vitest';
import { resolveEvalPack } from '../../../evals/harness/pack';
import { demoOrgSlugs, readDemoPack } from '@/lib/orgs/demo-packs';
import { getDeclaredPackConfig, readOrgConfigPack, resolvePackLocation } from './pack';

// A repo pack, copied out of the app and named through QN_PACKS_DIR, loads
// as it does from packs/: ORG_CONFIG_PACK (prompts and seeding), DEMO_ORG_PACKS
// and EVAL_PACK. Only where it lives, and so its labels, differ.

const PACKS = ['acme'];
let root: string;
let env: { QN_PACKS_DIR: string };

beforeAll(() => {
  root = mkdtempSync(path.join(tmpdir(), 'qn-packs-dir-'));
  env = { QN_PACKS_DIR: root };
  for (const name of PACKS) cpSync(path.join(process.cwd(), 'packs', name), path.join(root, name), { recursive: true });
});
afterAll(() => rmSync(root, { recursive: true, force: true }));
afterEach(() => vi.unstubAllEnvs());

describe('ORG_CONFIG_PACK from QN_PACKS_DIR', () => {
  it.each(PACKS)('reads the same files and config for %s', (name) => {
    const moved = resolvePackLocation(name, process.cwd(), env);
    expect(moved).toEqual({ dir: path.join(root, name), label: path.join(root, name) });
    expect(readOrgConfigPack(moved.dir)).toEqual(readOrgConfigPack(resolvePackLocation(name, process.cwd(), {}).dir));

    const repo = getDeclaredPackConfig(name);
    vi.stubEnv('QN_PACKS_DIR', root);
    const fromRoot = getDeclaredPackConfig(name);
    expect(fromRoot).not.toBe(repo);
    expect(fromRoot).toEqual(repo);
  });

  it('still ignores a path for the prompts', () => {
    vi.stubEnv('QN_PACKS_DIR', root);
    const warn = vi.spyOn(console, 'warn').mockImplementation(() => {});
    expect(getDeclaredPackConfig(path.join(root, 'acme'))).toBeUndefined();
    expect(warn).toHaveBeenCalledWith(expect.stringContaining('is not a pack name under the packs directory'));
    warn.mockRestore();
  });
});

describe('DEMO_ORG_PACKS from QN_PACKS_DIR', () => {
  it('reads the same demo org', () => {
    const repo = readDemoPack('acme', process.cwd(), {});
    expect(readDemoPack('acme', process.cwd(), env)).toEqual({ ...repo, label: path.join(root, 'acme', 'demo') });
    expect(demoOrgSlugs({ DEMO_ORG_PACKS: 'acme', ...env })).toEqual(demoOrgSlugs({ DEMO_ORG_PACKS: 'acme' }));
  });
});

describe('EVAL_PACK from QN_PACKS_DIR', () => {
  it.each(PACKS)('resolves the same %s eval pack, its cases included by absolute path', (name) => {
    const repo = resolveEvalPack({ EVAL_PACK: name }, undefined);
    const moved = resolveEvalPack({ EVAL_PACK: name, ...env }, undefined);
    const dir = path.join(root, name, 'evals');
    expect(moved).toEqual({
      ...repo,
      dir,
      label: dir,
      include: `${dir.split(path.sep).join('/')}/cases/**/*.eval.ts`,
      baselinePath: path.join(dir, 'baseline.json'),
      routingBaselinePath: path.join(dir, 'routing-baseline.json'),
    });
    expect(readdirSync(path.join(moved.dir, 'cases')).sort()).toEqual(readdirSync(path.join(repo.dir, 'cases')).sort());
  });
});
