import { readFileSync } from 'node:fs';
import path from 'node:path';
import { afterEach, describe, expect, it, vi } from 'vitest';

vi.mock('@/lib/org-config/store', () => ({ getLatestOrgConfigVersion: vi.fn() }));

const { loadEvalProfileEmailDomain } = await import('./profile-domain');
const store = await import('@/lib/org-config/store');

const read = (file: string) => readFileSync(path.join(process.cwd(), 'packs/acme', file), 'utf8');
const saved = (orgYaml: string) => ({
  version: 1,
  schemaVersion: 1,
  orgYaml,
  semanticYaml: read('semantic.yaml'),
  knowledgeMd: read('knowledge.md'),
});
const latest = (row: ReturnType<typeof saved> | null) =>
  vi.mocked(store.getLatestOrgConfigVersion).mockResolvedValue(row as Awaited<ReturnType<typeof store.getLatestOrgConfigVersion>>);

afterEach(() => {
  vi.unstubAllEnvs();
});

describe('loadEvalProfileEmailDomain', () => {
  it("takes the stored org config's first allowed domain over the declared pack's", async () => {
    latest(saved(read('org.yaml').replace('allowedEmailDomains: [example.com]', 'allowedEmailDomains: [stored.example, example.com]')));
    vi.stubEnv('ORG_CONFIG_PACK', 'acme');
    await expect(loadEvalProfileEmailDomain()).resolves.toBe('stored.example');
  });
  it("falls back to the declared pack's domains when nothing is stored, as sign-in does", async () => {
    latest(null);
    vi.stubEnv('ORG_CONFIG_PACK', 'acme');
    await expect(loadEvalProfileEmailDomain()).resolves.toBe('example.com');
  });
  it('throws when nothing is stored and no pack is declared', async () => {
    latest(null);
    vi.stubEnv('ORG_CONFIG_PACK', '');
    await expect(loadEvalProfileEmailDomain()).rejects.toThrow(/allows no email domains/);
  });
});
