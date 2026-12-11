import { readFileSync } from 'node:fs';
import path from 'node:path';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import type { ConnectionTestResult } from '@/lib/warehouse/adapters/snowflake/test-connection';
import { resolveEvalPack } from './pack';
import { checkSelfContainedPack, type PackPreflightDeps } from './pack-preflight';

const acme = resolveEvalPack({ EVAL_PACK: 'acme' }, undefined);
const PACK_DIRS = { acme: 'packs/acme', example: 'src/lib/org-config/__fixtures__/packs/example' };
const read = (pack: keyof typeof PACK_DIRS, file: string) => readFileSync(path.join(process.cwd(), PACK_DIRS[pack], file), 'utf8');
/** A saved version holding the pack as it is on disk: packs/acme, or the neutral example pack. */
const savedPack = (pack: keyof typeof PACK_DIRS, version = 3) => ({
  version,
  schemaVersion: 1,
  orgYaml: read(pack, 'org.yaml'),
  semanticYaml: read(pack, 'semantic.yaml'),
  knowledgeMd: read(pack, 'knowledge.md'),
});

const passed: ConnectionTestResult = { ok: true, checks: [{ id: 'connect', label: 'Sign in', status: 'pass', message: 'Signed in.' }] };

function deps(saved: Awaited<ReturnType<PackPreflightDeps['latestVersion']>>, result = passed) {
  return { latestVersion: vi.fn(async () => saved), testConnection: vi.fn(async () => result) };
}

beforeEach(() => {
  vi.spyOn(console, 'log').mockImplementation(() => {});
  vi.spyOn(console, 'warn').mockImplementation(() => {});
});
afterEach(() => {
  vi.restoreAllMocks();
});

describe('checkSelfContainedPack', () => {
  it("tests the saved org config's warehouse when the config is the pack's", async () => {
    const d = deps(savedPack('acme'));
    await checkSelfContainedPack(acme, d);
    expect(d.testConnection).toHaveBeenCalledWith(expect.objectContaining({ database: 'ACME_FREIGHT', role: 'ACME_QUERY_RO' }));
  });

  it('does not warn when the saved version is the pack on disk', async () => {
    await checkSelfContainedPack(acme, deps(savedPack('acme')));
    expect(console.warn).not.toHaveBeenCalled();
  });

  it('stops when nothing is saved, saying how to seed the pack', async () => {
    const d = deps(null);
    await expect(checkSelfContainedPack(acme, d)).rejects.toThrow(
      /packs\/acme\/evals runs on the org config of packs\/acme, and this database has none saved\..*ORG_CONFIG_PACK=acme/,
    );
    expect(d.testConnection).not.toHaveBeenCalled();
  });

  it("stops when another org's config is saved, naming it", async () => {
    const d = deps(savedPack('example', 7));
    await expect(checkSelfContainedPack(acme, d)).rejects.toThrow(
      'packs/acme/evals runs on the org config of packs/acme ("acme"), but this database\'s saved org config (version 7) is "example".',
    );
    expect(d.testConnection).not.toHaveBeenCalled();
  });

  it('warns, and goes on, when the saved version differs from the pack on disk', async () => {
    const d = deps({ ...savedPack('acme'), knowledgeMd: 'edited by an admin' });
    await checkSelfContainedPack(acme, d);
    expect(console.warn).toHaveBeenCalledWith(expect.stringContaining('The saved org config (version 3) differs from packs/acme'));
    expect(d.testConnection).toHaveBeenCalledOnce();
  });

  it('stops when the saved config has no warehouse section', async () => {
    const orgYaml = savedPack('acme').orgYaml.replace(/^warehouse:\n(?: .*\n)+/m, '');
    expect(orgYaml).not.toContain('ACME_QUERY_RO');
    const d = deps({ ...savedPack('acme'), orgYaml });
    await expect(checkSelfContainedPack(acme, d)).rejects.toThrow("can't be queried: it has no warehouse section");
  });

  it('stops when the warehouse fails the connection test, listing the failed checks', async () => {
    const failed: ConnectionTestResult = {
      ok: false,
      checks: [
        { id: 'credentials', label: 'Secret', status: 'pass', message: 'Read env:SNOWFLAKE_ACME_TOKEN.' },
        { id: 'connect', label: 'Sign in', status: 'fail', message: 'Role "ACME_QUERY_RO" doesn\'t exist or isn\'t granted to user "ACME_QUERY_SVC".' },
        { id: 'query', label: 'Run a query', status: 'unknown', message: 'Not checked: an earlier step failed.' },
      ],
    };
    await expect(checkSelfContainedPack(acme, deps(savedPack('acme'), failed))).rejects.toThrow(
      '[eval] packs/acme/evals: the warehouse (ACME_FREIGHT as ACME_QUERY_RO on myorg-myaccount) is unreachable:\n' +
        '  Sign in: Role "ACME_QUERY_RO" doesn\'t exist or isn\'t granted to user "ACME_QUERY_SVC".\n' +
        'Set it up as packs/acme/README.md describes, then rerun.',
    );
  });
});
