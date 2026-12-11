import type { ConnectorHealth, ConnectorSections, IntegrationKey } from './types';

/** For connectors with nothing to configure. */
export async function builtinHealth(): Promise<ConnectorHealth> {
  return { status: 'ok', source: 'builtin' };
}

/**
 * A stored org config decides: its `integrations.<key>` section, or no section
 * (= no tools, per schema.ts). With no stored config, the env the connector's
 * tools read today decides (the migration window, as in org-config/catalog.ts).
 * `envMissing` names what is unset. `deploymentEnv` false: no env fallback
 * (an org other than the deployment's, src/lib/orgs/platform.ts).
 */
export function configOrEnvHealth(
  stored: ConnectorSections | undefined,
  key: IntegrationKey,
  envMissing: () => string[],
  deploymentEnv: boolean,
): ConnectorHealth {
  if (!stored && !deploymentEnv) return { status: 'unconfigured', source: 'org-config' };
  if (stored) {
    const section = stored.integrations[key];
    if (!section) return { status: 'unconfigured', source: 'org-config' };
    return { status: section.enabled ? 'ok' : 'disabled', source: 'org-config' };
  }
  const missing = envMissing();
  return missing.length > 0 ? { status: 'unconfigured', source: 'env', missing } : { status: 'ok', source: 'env' };
}

/** The given env vars that are unset or empty. */
export function unsetEnv(...names: string[]): string[] {
  return names.filter((name) => !process.env[name]);
}
