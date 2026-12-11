import { resolveBranding, unconfiguredBranding, type Branding } from './branding';
import { parseOrgConfigFiles } from './loader';

// After a failed read, the fallback is served this long before the next try,
// so an outage doesn't reload the config and log on every request.
const RETRY_AFTER_MS = 30_000;

// By org id.
const lastGood = new Map<string, Branding>();
const failedAt = new Map<string, number>();

/**
 * Server-only: the branding of the org's current config (cached, NOTIFY-
 * invalidated, so a saved change shows on the next page load without a restart;
 * the root layout doesn't re-render on client-side navigation).
 * Kept out of ./branding so client components importing that module don't pull
 * in the DB client.
 *
 * Never throws: every page renders through it. If the config can't be read
 * (a stored version that no longer validates, a DB error) it logs and returns
 * the last branding it read, or, with none, neutral branding that names no
 * company (source 'fallback').
 */
export async function getBranding(orgId: string): Promise<Branding> {
  const failed = failedAt.get(orgId);
  if (failed !== undefined && Date.now() - failed < RETRY_AFTER_MS) return fallback(orgId);
  try {
    // Imported lazily so this module doesn't open a pool at import.
    // Only the branding sections: another section failing validation under this
    // build (a newer schema's row in the shared preview DB) mustn't strip the
    // company name and logo from every page.
    const { getOrgBrandingSections } = await import('./current');
    const sections = await getOrgBrandingSections(orgId);
    let branding: Branding;
    if (sections) {
      branding = resolveBranding(sections);
    } else {
      // The declared pack names the deployment's company: another org's is neutral.
      const { getDeclaredPackConfig } = await import('./pack');
      const { usesDeploymentSettings } = await import('@/lib/orgs/platform');
      branding = unconfiguredBranding(usesDeploymentSettings(orgId) ? getDeclaredPackConfig() : undefined);
    }
    lastGood.set(orgId, structuredClone(branding));
    failedAt.delete(orgId);
    return branding;
  } catch (err) {
    console.error(
      `[branding] could not read the org config; using ${lastGood.has(orgId) ? 'the last branding read' : 'neutral branding'}:`,
      err,
    );
    failedAt.set(orgId, Date.now());
    return fallback(orgId);
  }
}

function fallback(orgId: string): Branding {
  const last = lastGood.get(orgId);
  if (last) return structuredClone(last);
  return { ...resolveBranding(parseOrgConfigFiles({})), source: 'fallback' };
}
