/**
 * Validates an org pack's config files (org.yaml, semantic.yaml, knowledge.md,
 * evals.yaml) without a running app or a database. See docs/PACKS.md.
 *
 *   npx tsx scripts/check-pack.ts <pack directory>     (from the repository root)
 *
 * It runs the validation that stops the server from starting with
 * ORG_CONFIG_PACK, the host check made before the pack is stored for the
 * deployment's own org (hosts the app never connects to, such as localhost), and
 * the roles.yaml check that otherwise leaves the install without an owner.
 * A pack with its own connectors is checked against them, as a build with
 * CONNECTOR_PACK=<that pack> reads it: the script loads and runs the pack's
 * connectors/config.ts for that. It connects to nothing.
 *
 * Exits 0 when the pack is valid, 1 with one line per problem (file, path and
 * line) when it is not, 2 on a usage error. Warnings don't change the exit code.
 */
import { existsSync } from 'node:fs';
import Module from 'node:module';
import path from 'node:path';

const dir = process.argv[2];
if (!dir || process.argv.length > 3) {
  console.error('usage: npx tsx scripts/check-pack.ts <pack directory>');
  process.exit(2);
}

// The schema takes a pack's own integrations from #org-pack/connector-config,
// which plain Node and tsx resolve to no-pack.ts (package.json "imports"): the
// pack's connector settings would read as unknown keys. Point it at this pack's
// file instead, as connector-pack.mjs does for a build. This patches the
// CommonJS resolver, which is what loads these files under tsx (package.json
// has no "type"); check-pack-script.test.ts fails if that stops being true.
const connectorConfig = path.resolve(dir, 'connectors', 'config.ts');
if (existsSync(connectorConfig)) {
  const M = Module as unknown as { _resolveFilename(request: string, ...rest: unknown[]): string };
  const resolveFilename = M._resolveFilename;
  M._resolveFilename = (request, ...rest) => resolveFilename.call(M, request === '#org-pack/connector-config' ? connectorConfig : request, ...rest);
}

async function main(): Promise<void> {
  // Imported after the patch: a static import would load the schema before it.
  const { isConsumerEmailDomain } = await import('../src/lib/auth/consumer-email-domains');
  const { SINGLE_ORG_ID } = await import('../src/lib/db/schema');
  const { evalCaseConnectionIssues } = await import('../src/lib/org-config/eval-connections');
  const { OrgConfigError, parseOrgConfigFiles, withIssueLines } = await import('../src/lib/org-config/loader');
  const { outboundHostIssues } = await import('../src/lib/org-config/outbound-hosts');
  const { isPackName, readOrgConfigPack } = await import('../src/lib/org-config/pack');
  const { readRoleSeeds } = await import('../src/lib/roles/bootstrap');

  const files = readOrgConfigPack(dir);
  // What the seed checks for the deployment's own org (parseOrgConfigForSave),
  // whose host policy allows private networks. Server start (getDeclaredPackConfig)
  // parses without the env fallback, which only leaves checks out.
  const config = parseOrgConfigFiles(files, { envFallbackConnection: true });
  const hosts = withIssueLines(files.orgYaml, outboundHostIssues(config.org, { allowPrivate: true }));
  if (hosts.length > 0) throw new OrgConfigError(hosts);
  // Role seeding refuses a roles.yaml it can't use (an unknown key, an owner or
  // admin outside the pack's domains) and only logs it, at start and at each
  // sign-in, so the install gets no owner (src/lib/roles/bootstrap.ts). A pack
  // admits by domain only: allowedEmails is a first-run install's.
  const domains = config.org.org.allowedEmailDomains;
  await readRoleSeeds({ ORG_CONFIG_PACK: path.resolve(dir) }, domains).catch((err: unknown) => {
    // A YAML syntax error or an unreadable file comes back without the file's name.
    const message = err instanceof Error ? err.message : String(err);
    throw new Error(message.includes('roles.yaml') ? message : `roles.yaml: ${message}`);
  });

  const name = path.basename(path.resolve(dir));
  const consumer = domains.filter(isConsumerEmailDomain);
  const providers = config.org.auth.providers;
  const warnings = [
    ...(isPackName(name) ? [] : [`"${name}" is not a pack name (lowercase letters, digits and dashes), so ORG_CONFIG_PACK can't name it under the packs directory`]),
    // A save in Settings refuses a config nobody could sign in with; a pack is stored as it is.
    ...(domains.length === 0 ? ['org.allowedEmailDomains is empty: nobody can sign in'] : []),
    // A save in Settings asks for confirmation; a pack is stored as it is.
    ...(consumer.length > 0 ? [`org.allowedEmailDomains has ${consumer.join(', ')}: anyone with an address there could sign in`] : []),
    ...(providers.length > 0 && providers.every((p) => 'clientSecretRef' in p && p.clientSecretRef.startsWith('secret:'))
      ? ['every auth.providers entry reads a secret: reference: a new install offers no sign-in method until those secrets are saved']
      : []),
    // A pack sync stores such a case and logs this; the case then errors when it runs.
    ...evalCaseConnectionIssues(SINGLE_ORG_ID, config.org, files.evalsYaml ?? '', '').map((i) => `evals.yaml${i.line ? `:${i.line}` : ''} ${i.message}`),
  ];
  for (const warning of warnings) console.warn(`warning: ${warning}`);
  const connections = Object.keys(config.org.connections ?? (config.org.warehouse ? { warehouse: true } : {}));
  console.log(`${dir}: valid (${connections.length} connection(s), ${config.semantic.cubes.length} cube(s), ${config.semantic.metrics.length} metric(s))`);
}

main().catch((err) => {
  console.error(`${dir}: ${err instanceof Error ? err.message : String(err)}`);
  process.exit(1);
});
