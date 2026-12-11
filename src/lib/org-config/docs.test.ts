import { execFileSync } from 'node:child_process';
import { existsSync, readFileSync } from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { describe, expect, it, vi } from 'vitest';
import { renderOrgConfigDocs } from '../../../scripts/gen-org-config-docs.mjs';
import { PACK_INTEGRATIONS } from './schema';

const repoRoot = fileURLToPath(new URL('../../../', import.meta.url));
const schemaFile = path.join(repoRoot, 'src/lib/org-config/schema.ts');
// package.json "imports": where Node resolves #org-pack/ specifiers without an alias.
const packageImports: Record<string, string> = JSON.parse(readFileSync(path.join(repoRoot, 'package.json'), 'utf8')).imports;

/**
 * The runtime imports of `file` and everything it imports, as "importer: specifier"
 * for any that Node's type stripping can't resolve: anything but zod, the
 * package.json imports and relative paths with their .ts extension. Type-only
 * imports are stripped, so they don't count.
 */
function unloadableImports(file: string, seen = new Set<string>()): string[] {
  if (seen.has(file)) return [];
  seen.add(file);
  const source = readFileSync(file, 'utf8');
  const bad: string[] = [];
  const statements = source.matchAll(/^\s*(?:import|export)\s+(?!type\b)(?:[^'";]*?\sfrom\s+)?['"]([^'"]+)['"]/gm);
  for (const [, specifier] of statements) {
    if (specifier === 'zod') continue;
    if (Object.hasOwn(packageImports, specifier)) {
      bad.push(...unloadableImports(path.join(repoRoot, packageImports[specifier]), seen));
      continue;
    }
    const target = path.resolve(path.dirname(file), specifier);
    if (!specifier.startsWith('.') || !specifier.endsWith('.ts') || !existsSync(target)) {
      bad.push(`${path.relative(repoRoot, file)}: ${specifier}`);
      continue;
    }
    bad.push(...unloadableImports(target, seen));
  }
  return bad;
}

describe('docs/ORG_CONFIG.md', () => {
  // Generated without any pack's integrations, as the script runs under plain Node, whatever pack the build compiles in.
  it('matches the schema, with no pack (run node scripts/gen-org-config-docs.mjs)', async () => {
    vi.resetModules();
    vi.doMock('#org-pack/connector-config', () => import('@/lib/agent/connectors/no-pack'));
    try {
      const { renderOrgConfigDocs: render } = await import('../../../scripts/gen-org-config-docs.mjs');
      const current = readFileSync(fileURLToPath(new URL('../../../docs/ORG_CONFIG.md', import.meta.url)), 'utf8');
      expect(current).toBe(render());
      expect(current).not.toMatch(/packs\//i);
    } finally {
      vi.doUnmock('#org-pack/connector-config');
      vi.resetModules();
    }
  });

  // Rendered with the example fixture pack's integrations, so a pack's own fields are checked whatever pack the build compiles in.
  it('has a customer copy that matches the schema, without pack-only fields (run node scripts/gen-org-config-docs.mjs)', async () => {
    vi.resetModules();
    vi.doMock('#org-pack/connector-config', () => import('./__fixtures__/example-pack-config'));
    try {
      const { renderOrgConfigDocs: render } = await import('../../../scripts/gen-org-config-docs.mjs');
      const { PACK_INTEGRATIONS: integrations } = await import('./schema');
      expect(Object.keys(integrations)).toEqual(['exampleDb', 'exampleApi']);
      const current = readFileSync(fileURLToPath(new URL('../../../docs/customer/ORG_CONFIG.md', import.meta.url)), 'utf8');
      expect(current).toBe(render({ customer: true }));
      expect(current).toBe(renderOrgConfigDocs({ customer: true }));
      for (const key of [...Object.keys(integrations), ...Object.keys(PACK_INTEGRATIONS)]) {
        expect(current).not.toContain(`integrations.${key}`);
      }
      for (const key of Object.keys(integrations)) expect(render()).toContain(`\`integrations.${key}\``);
      expect(current).not.toMatch(/packs\//i);
    } finally {
      vi.doUnmock('#org-pack/connector-config');
      vi.resetModules();
    }
  });

  it("says the agent's SQL tools run on every connection, not only a Snowflake default (W.9)", () => {
    const connections = renderOrgConfigDocs({ customer: true }).split('\n').find((line) => line.startsWith('The databases the org connects'));
    expect(connections).toContain("The agent's SQL tools run on every enabled connection, of any engine.");
    expect(connections).not.toMatch(/default connection, which must be of type snowflake/);
  });

  it("lists the fields of a field that is itself a union (a Databricks connection's auth)", () => {
    const rows = renderOrgConfigDocs({ customer: true });
    for (const field of ['auth[mode=pat].secretRef', 'auth[mode=oauth-m2m].clientId', 'auth[mode=oauth-m2m].secretRef']) {
      expect(rows).toContain('`connections.<id>[type=databricks].' + field + '`');
    }
  });

  // Vitest resolves "@/" and extensionless imports; the generator runs schema.ts
  // under plain Node with type stripping, which doesn't. An import schema.ts
  // gains without its .ts extension passes the test above and still breaks the
  // script. Static, so it runs on any Node (CI is on 20, which can't strip types).
  it('schema.ts imports only zod and .ts-suffixed siblings, as the generator needs', () => {
    expect(unloadableImports(schemaFile)).toEqual([]);
  });

  // The same check for real, where Node can strip types (22.6+): local runs.
  it.skipIf(!(process.features as { typescript?: unknown }).typescript)('schema.ts loads under plain Node', () => {
    expect(() =>
      execFileSync(process.execPath, ['--input-type=module', '-e', "await import('./src/lib/org-config/schema.ts')"], {
        cwd: repoRoot,
        stdio: 'pipe',
        timeout: 20_000,
      }),
    ).not.toThrow();
  }, 30_000);
});
