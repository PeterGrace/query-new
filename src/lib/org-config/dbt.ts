import type { OrgConfig } from './schema';

// Pure (type-only import) so the prompts and the dbt tools can share it without
// pulling in the DB client.

export type DbtSection = NonNullable<OrgConfig['org']['integrations']['dbt']>;

/** The slice of a config the dbt settings read: the tools pass getOrgSection('integrations'). */
export type DbtConfig = { org: Pick<OrgConfig['org'], 'integrations'> };

/** The enabled dbt integration of a saved config, or null. */
export function dbtSection(cfg: DbtConfig | undefined): DbtSection | null {
  const dbt = cfg?.org.integrations.dbt;
  return dbt?.enabled && dbt.repo ? dbt : null;
}

/**
 * The GitHub repo holding the dbt project, or null when none is configured.
 * With a saved config, its enabled dbt integration and nothing else; with no
 * saved config, GITHUB_DBT_REPO, read on every call rather than at import.
 * `deploymentEnv` false (an org other than the deployment's, see
 * src/lib/orgs/platform.ts): no env, so null with no saved config.
 */
export function dbtRepo(cfg: DbtConfig | undefined, deploymentEnv: boolean): string | null {
  if (!cfg) return deploymentEnv ? process.env.GITHUB_DBT_REPO || null : null;
  return dbtSection(cfg)?.repo ?? null;
}

/** `root` as a path prefix: "dbt_project/" for "dbt_project", "./dbt_project/" or "/dbt_project"; "" for the repo root. */
export function dbtRootPrefix(root: string | undefined): string {
  const trimmed = (root ?? '').replace(/^(\.\/|\/)+/, '').replace(/\/+$/, '');
  return trimmed && trimmed !== '.' ? `${trimmed}/` : '';
}

/** Where the dbt lineage tools read the manifest: a CI artifact, or a file in the repo. */
export type DbtManifestSource = { kind: 'artifact'; name: string } | { kind: 'path'; path: string };

/**
 * The manifest source a dbt section configures: manifestArtifact, else
 * manifestPath (without leading "./" or "/"); null when it sets neither, and
 * the lineage tools are off. The drafter's target/manifest.json default is
 * not a source here: most repos don't commit target/.
 */
export function dbtManifestSource(dbt: DbtSection | null): DbtManifestSource | null {
  if (dbt?.manifestArtifact) return { kind: 'artifact', name: dbt.manifestArtifact };
  const path = dbt?.manifestPath?.replace(/^(\.\/|\/)+/, '');
  return path ? { kind: 'path', path } : null;
}

/**
 * How the dbt tools authenticate to GitHub: the saved config's dbt section
 * (secret references), else the env it replaces. Server-only: the env variant
 * carries secret values, so never log or return it.
 */
export type DbtCredentials =
  | { source: 'org-config'; appId?: string; privateKeyRef?: string; installationId?: string; tokenRef?: string }
  | { source: 'env'; appId?: string; privateKey?: string; installationId?: string; token?: string };

/** Pass the saved config, as for dbtRepo: env applies only when none is saved, and only with `deploymentEnv`. */
export function dbtCredentials(cfg: DbtConfig | undefined, deploymentEnv: boolean): DbtCredentials {
  if (!cfg && !deploymentEnv) return { source: 'org-config' };
  if (cfg) {
    const dbt = cfg.org.integrations.dbt;
    return {
      source: 'org-config',
      appId: dbt?.appId,
      privateKeyRef: dbt?.privateKeyRef,
      installationId: dbt?.installationId,
      tokenRef: dbt?.tokenRef,
    };
  }
  return {
    source: 'env',
    appId: process.env.GITHUB_APP_ID || undefined,
    privateKey: process.env.GITHUB_APP_PRIVATE_KEY || undefined,
    installationId: process.env.GITHUB_APP_INSTALLATION_ID || undefined,
    token: process.env.GITHUB_PERSONAL_ACCESS_TOKEN || undefined,
  };
}
