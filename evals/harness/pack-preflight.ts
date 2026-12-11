import path from 'node:path';
import { OrgConfigError, parseOrgConfigFiles, readStoredOrgConfig, type StoredOrgConfigFiles } from '@/lib/org-config/loader';
import { readOrgConfigPack } from '@/lib/org-config/pack';
import type { WarehouseSection } from '@/lib/org-config/warehouse';
import type { ConnectionTestResult } from '@/lib/warehouse/adapters/snowflake/test-connection';
import type { EvalPack } from './pack';

// A self-contained eval pack (evals/pack.json) is graded on its own org: the
// agent's prompts, catalog and warehouse all come from the saved org config,
// as in the app. Before any case runs (and costs anything), check that the
// saved config is the pack's and that its warehouse answers: otherwise every
// case would fail on a connection error, or pass judgement on another org's data.

export interface PackPreflightDeps {
  /** The latest saved org config version, null when nothing is saved (store.ts getLatestOrgConfigVersion). */
  latestVersion: () => Promise<(StoredOrgConfigFiles & { version: number }) | null>;
  /** Settings → Admin → Warehouse's connection test (src/lib/warehouse/adapters/snowflake/test-connection.ts). */
  testConnection: (section: WarehouseSection) => Promise<ConnectionTestResult>;
}

/** Throws, saying what to fix, unless the saved org config is `pack`'s and its warehouse passes the connection test. */
export async function checkSelfContainedPack(pack: EvalPack, deps: PackPreflightDeps): Promise<void> {
  const packLabel = path.posix.dirname(pack.label);
  const packFiles = readOrgConfigPack(path.dirname(pack.dir));
  const packId = parseOrgConfigFiles(packFiles).org.org.id;
  const seed = `Run it on a database of its own, seeded from the pack: start the app on that database once with ORG_CONFIG_PACK=${packId} (src/instrumentation.ts seeds an empty store), then rerun.`;

  const row = await deps.latestVersion();
  if (!row) throw new Error(`[eval] ${pack.label} runs on the org config of ${packLabel}, and this database has none saved. ${seed}`);
  const { sections } = readStoredOrgConfig(row);
  const storedId = sections.org instanceof OrgConfigError ? undefined : sections.org.id;
  if (storedId !== packId) {
    const saved = storedId ? `is "${storedId}"` : "has an org section that doesn't validate";
    throw new Error(`[eval] ${pack.label} runs on the org config of ${packLabel} ("${packId}"), but this database's saved org config (version ${row.version}) ${saved}. ${seed}`);
  }
  if (row.orgYaml !== packFiles.orgYaml || row.semanticYaml !== packFiles.semanticYaml || row.knowledgeMd !== packFiles.knowledgeMd) {
    console.warn(
      `[eval] The saved org config (version ${row.version}) differs from ${packLabel}; the cases run on the saved one. Restart the app on this database with ORG_CONFIG_PACK=${packId} to update it.`,
    );
  }

  const warehouse = sections.warehouse;
  if (!warehouse || warehouse instanceof OrgConfigError) {
    const why = warehouse ? `its warehouse section doesn't validate (${warehouse.message})` : 'it has no warehouse section';
    throw new Error(`[eval] ${pack.label}: the saved org config (version ${row.version}) can't be queried: ${why}.`);
  }
  const target = `${warehouse.database} as ${warehouse.role ?? warehouse.username} on ${warehouse.account}`;
  console.log(`[eval] Checking the warehouse: ${target}`);
  const result = await deps.testConnection(warehouse);
  if (!result.ok) {
    const failed = result.checks.filter((c) => c.status === 'fail').map((c) => `  ${c.label}: ${c.message}`);
    throw new Error(`[eval] ${pack.label}: the warehouse (${target}) is unreachable:\n${failed.join('\n')}\nSet it up as ${packLabel}/README.md describes, then rerun.`);
  }
}
