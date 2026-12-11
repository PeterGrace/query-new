import { mkdirSync, mkdtempSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import path from 'node:path';
import { describe, expect, it, vi } from 'vitest';
import { OrgConfigError } from './loader';
import { getDeclaredPackConfig, packsRoot, resolvePackDir } from './pack';

describe('packsRoot', () => {
  it('is packs/ in the app root while QN_PACKS_DIR is unset or blank', () => {
    expect(packsRoot({}, '/app')).toBe('/app/packs');
    expect(packsRoot({ QN_PACKS_DIR: '  ' }, '/app')).toBe('/app/packs');
  });

  it('takes QN_PACKS_DIR, absolute or relative to the app root', () => {
    expect(packsRoot({ QN_PACKS_DIR: '/srv/packs' }, '/app')).toBe('/srv/packs');
    expect(packsRoot({ QN_PACKS_DIR: ' /srv/packs/ ' }, '/app')).toBe('/srv/packs');
    expect(packsRoot({ QN_PACKS_DIR: 'org-packs' }, '/app')).toBe('/app/org-packs');
    expect(packsRoot({ QN_PACKS_DIR: '../shared/packs' }, '/app')).toBe('/shared/packs');
  });

  it('reads the process env by default', () => {
    vi.stubEnv('QN_PACKS_DIR', '/srv/packs');
    try {
      expect(packsRoot()).toBe('/srv/packs');
    } finally {
      vi.unstubAllEnvs();
    }
  });
});

describe('resolvePackDir', () => {
  it('is <packs dir>/<name>', () => {
    expect(resolvePackDir('example', {}, '/app')).toBe('/app/packs/example');
    expect(resolvePackDir('acme', { QN_PACKS_DIR: '/srv/packs' }, '/app')).toBe('/srv/packs/acme');
  });

  it.each(['', '.', '..', '../etc', 'a/b', 'a\\b', '/etc', 'Example', '-acme', 'acme '])('refuses %j, which is not a pack name', (name) => {
    expect(() => resolvePackDir(name, { QN_PACKS_DIR: '/srv/packs' }, '/app')).toThrow('is not a pack name under the packs directory');
  });
});

describe('getDeclaredPackConfig', () => {
  it('is undefined when no pack is declared', () => {
    expect(getDeclaredPackConfig(undefined)).toBeUndefined();
    expect(getDeclaredPackConfig('  ')).toBeUndefined();
  });

  it('parses packs/<name> and caches it', () => {
    const config = getDeclaredPackConfig('acme');
    expect(config?.semantic.cubes.some((c) => c.primary)).toBe(true);
    expect(getDeclaredPackConfig(' acme ')).toBe(config);
  });

  it.each(['../packs/acme', '/etc', 'packs/acme', '..', 'Acme'])('ignores %s, which is not a pack name', (spec) => {
    const warn = vi.spyOn(console, 'warn').mockImplementation(() => {});
    expect(getDeclaredPackConfig(spec)).toBeUndefined();
    warn.mockRestore();
  });

  it('throws for a declared pack that does not exist', () => {
    expect(() => getDeclaredPackConfig('no-such-pack')).toThrow();
  });

  it('remembers an invalid pack instead of reading it again on every run', () => {
    const cwd = mkdtempSync(path.join(tmpdir(), 'pack-test-'));
    try {
      mkdirSync(path.join(cwd, 'packs/acme'), { recursive: true });
      writeFileSync(path.join(cwd, 'packs/acme/org.yaml'), 'unknownKey: 1\n');
      expect(() => getDeclaredPackConfig('acme', cwd)).toThrow(OrgConfigError);
      writeFileSync(path.join(cwd, 'packs/acme/org.yaml'), '');
      expect(() => getDeclaredPackConfig('acme', cwd)).toThrow(OrgConfigError);
    } finally {
      rmSync(cwd, { recursive: true, force: true });
    }
  });
});
