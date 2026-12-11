import { spawnSync } from 'node:child_process';
import { mkdirSync, mkdtempSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { afterAll, describe, expect, it } from 'vitest';

// scripts/check-pack.ts end to end: it has to load with no database or env,
// and to refuse what the app refuses to store, not only what fails to parse.

const ROOT = fileURLToPath(new URL('../../../', import.meta.url));
const scratch = mkdtempSync(path.join(tmpdir(), 'check-pack-'));
afterAll(() => rmSync(scratch, { recursive: true, force: true }));

function pack(name: string, files: Record<string, string>): string {
  const dir = path.join(scratch, name);
  mkdirSync(dir);
  for (const [file, content] of Object.entries(files)) {
    mkdirSync(path.dirname(path.join(dir, file)), { recursive: true });
    writeFileSync(path.join(dir, file), content);
  }
  return dir;
}

// Nothing of the app's env: the script must not need a database or settings to load.
function check(...args: string[]) {
  return spawnSync(process.execPath, ['--import', 'tsx', 'scripts/check-pack.ts', ...args], {
    cwd: ROOT,
    encoding: 'utf8',
    env: { PATH: process.env.PATH ?? '', NODE_ENV: 'test' },
  });
}

const POSTGRES = (host: string) =>
  `connections:\n  app:\n    type: postgres\n    label: App\n    default: true\n    host: ${host}\n    database: app\n    user: reader\n    schemas: [public]\n    auth: { mode: password, secretRef: secret:app-db-password }\n`;

describe('scripts/check-pack.ts', () => {
  it('passes the example config, warning that its only sign-in provider reads a stored secret', () => {
    const run = check('examples/org-config/minimal');
    expect(run.stderr).toContain('warning: every auth.providers entry reads a secret: reference');
    expect(run.stdout).toMatch(/^examples\/org-config\/minimal: valid \(\d+ connection\(s\), 1 cube\(s\), 3 metric\(s\)\)\n$/);
    expect(run.status).toBe(0);
  }, 30_000);

  it('refuses what the app would not store: a host it never connects to, and a file the database cannot hold', () => {
    const localhost = check(pack('localhost', { 'org.yaml': POSTGRES('localhost') }));
    expect(localhost.status).toBe(1);
    expect(localhost.stderr).toContain('org.yaml:6 connections.app.host: "localhost"');
    const nul = check(pack('nul', { 'org.yaml': POSTGRES('db.example.com'), 'knowledge.md': 'notes\0more\n' }));
    expect(nul.status).toBe(1);
    expect(nul.stderr).toContain('knowledge.md: Contains a NUL byte');
  }, 30_000);

  it('warns, without failing, about a consumer sign-in domain and an eval case on a connection the pack lacks', () => {
    const run = check(
      pack('warned', {
        'org.yaml': `org:\n  allowedEmailDomains: [gmail.com]\n${POSTGRES('db.example.com')}`,
        'evals.yaml': 'cases:\n  - id: a\n    question: q\n    expect:\n      kpis:\n        - { name: n, column: c, connection: nothere, referenceSql: SELECT 1 AS c }\n',
      }),
    );
    expect(run.status).toBe(0);
    expect(run.stderr).toContain('warning: org.allowedEmailDomains has gmail.com');
    expect(run.stderr).toContain('warning: evals.yaml:6 Case "a" runs its reference SQL on connection "nothere"');
    expect(run.stdout).toContain('valid (1 connection(s)');
  }, 30_000);

  it('checks a pack that ships connectors against its own connector settings', () => {
    const orgYaml = `org:\n  allowedEmailDomains: [example.com]\n${POSTGRES('db.example.com')}integrations:\n  exampleDb:\n    connectionStringRef: secret:example-db\n`;
    // No imports, as a pack's config module has none at run time: the kit is handed in.
    const config = `export const PACK_CONNECTOR_CONFIG = {
  integrations: {
    exampleDb: {
      schema: ({ z, enabledFlag, SecretRefSchema }: any) => z.strictObject({ enabled: enabledFlag, connectionStringRef: SecretRefSchema.optional() }),
      docs: 'Example.',
      description: { title: 'Example DB', summary: 'Example.', howItWorks: [] },
      setupSteps: [],
    },
  },
  dashboardSurface: [],
};
`;
    const withConnectors = check(pack('with-connectors', { 'org.yaml': orgYaml, 'connectors/config.ts': config }));
    expect(withConnectors.stderr).not.toContain('Unknown key');
    expect(withConnectors.status).toBe(0);
    // The same org.yaml with no connectors beside it: the key belongs to no pack.
    const without = check(pack('without-connectors', { 'org.yaml': orgYaml }));
    expect(without.status).toBe(1);
    expect(without.stderr).toContain('integrations.exampleDb: Unknown key "exampleDb"');
  }, 30_000);

  it('refuses a roles.yaml the app could not seed from, and warns when no sign-in domain is set', () => {
    const orgYaml = `org:\n  allowedEmailDomains: [example.com]\n${POSTGRES('db.example.com')}`;
    const seeded = check(pack('seeded', { 'org.yaml': orgYaml, 'roles.yaml': 'owners: [owner@example.com]\nadmins: [admin@example.com]\n' }));
    expect(seeded.stderr).not.toContain('org.allowedEmailDomains is empty');
    expect(seeded.status).toBe(0);
    const outsider = check(pack('outsider', { 'org.yaml': orgYaml, 'roles.yaml': 'owners: [owner@elsewhere.example]\n' }));
    expect(outsider.status).toBe(1);
    expect(outsider.stdout).toBe('');
    expect(outsider.stderr).toMatch(/roles\.yaml: owner@elsewhere\.example could never sign in/);
    const unknownKey = check(pack('unknown-role', { 'org.yaml': orgYaml, 'roles.yaml': 'owner: [owner@example.com]\n' }));
    expect(unknownKey.status).toBe(1);
    expect(unknownKey.stdout).toBe('');
    expect(unknownKey.stderr).toContain('roles.yaml is invalid');
    const malformed = check(pack('malformed-roles', { 'org.yaml': orgYaml, 'roles.yaml': 'owners: [owner@example.com\n' }));
    expect(malformed.status).toBe(1);
    expect(malformed.stderr).toContain('roles.yaml: ');
    const noDomains = check(pack('no-domains', { 'org.yaml': POSTGRES('db.example.com') }));
    expect(noDomains.status).toBe(0);
    expect(noDomains.stderr).toContain('warning: org.allowedEmailDomains is empty: nobody can sign in');
  }, 60_000);

  it('exits 1 for a directory with no org.yaml and 2 with no argument', () => {
    const empty = check(pack('empty', {}));
    expect(empty.status).toBe(1);
    expect(empty.stderr).toContain('org.yaml');
    expect(check().status).toBe(2);
  }, 30_000);
});
