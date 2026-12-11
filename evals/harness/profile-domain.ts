import { SINGLE_ORG_ID } from '@/lib/db/schema';
import { OrgConfigError, readStoredOrgConfig } from '@/lib/org-config/loader';
import { getDeclaredPackConfig } from '@/lib/org-config/pack';
import { getLatestOrgConfigVersion } from '@/lib/org-config/store';
import { evalProfileEmailDomain } from '../config';

/**
 * The email domain of eval profiles (see evals/config.ts): the first domain the
 * deployment's stored org config allows or, with nothing stored, the declared
 * ORG_CONFIG_PACK's, as sign-in falls back to (src/lib/auth/config.ts
 * envAuthSettings). Reads the store directly rather than through
 * getAllowedEmailDomains, whose LISTEN connection would keep the vitest main
 * process alive after the suite.
 */
export async function loadEvalProfileEmailDomain(): Promise<string> {
  const row = await getLatestOrgConfigVersion(SINGLE_ORG_ID);
  if (!row) return evalProfileEmailDomain(getDeclaredPackConfig()?.org.org.allowedEmailDomains);
  const org = readStoredOrgConfig(row).sections.org;
  if (org instanceof OrgConfigError) throw org;
  return evalProfileEmailDomain(org?.allowedEmailDomains);
}
