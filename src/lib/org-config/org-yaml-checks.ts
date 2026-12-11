import { configAllowedEmailDomains } from '@/lib/auth/config';
import { consumerDomainSaveRefusal } from '@/lib/auth/consumer-email-domains';
import { findSelfLockout } from '@/lib/auth/lockout';
import { isAllowedEmailDomain } from '@/lib/auth/validation';
import { resolveLlmProviderConfig } from '@/lib/agent/provider-config';
import { usesDeploymentSettings } from '@/lib/orgs/platform';
import { BRAND_ASSET_KINDS, brandAssetRef } from './brand-asset-ref';
import { getLatestBrandAssetInfo } from './brand-assets-store';
import { llmSaveIssue, missingEnvKeyMessage } from './llm-checks';
import { offHostKeyImportRefusal, storedLlmSection } from './llm-form';
import { OrgConfigError, readStoredOrgConfig, type OrgConfigIssue } from './loader';
import type { LlmSection, OrgConfig } from './schema';
import { resolveSecretRef } from './secrets';
import type { OrgConfigVersionRow } from './store';

// Server-only: the checks a save of a whole org.yaml makes beyond validation,
// shared by the import (PUT /api/admin/org-config) and the Config files page
// (PUT /api/admin/org-config/files/org.yaml). Each guards against a save that
// would lock everyone out, send the LLM key somewhere new or name a brand
// image nobody uploaded; the admin may confirm the first two past them.
// Settings → Admin → Branding shares the brand image check.

export type OrgYamlConfirmation = 'allowSelfLockout' | 'allowConsumerDomain' | 'allowOffHostKey';

export interface OrgYamlSaveRefusal {
  error: string;
  issues?: OrgConfigIssue[];
  consumerDomains?: string[];
  /** The confirmation that lets the save past this refusal; none when the config must change. */
  confirm?: OrgYamlConfirmation;
}

export interface OrgYamlSaveChecks {
  orgId: string;
  /** The saving admin's email. */
  email: string;
  /** The config that would be saved. */
  config: OrgConfig;
  /** The version the save goes over; null before the first. */
  stored: OrgConfigVersionRow | null;
  confirmed: Partial<Record<OrgYamlConfirmation, boolean>>;
  /**
   * How a refusal says to confirm: the import names its request field, a page
   * its control. `lockout` and `consumer` end a sentence the check starts.
   */
  howToConfirm: {
    lockout: string;
    consumer: string;
    offHostKey: (llm: LlmSection, stored: LlmSection | null) => string | null;
  };
}

/** The import's wording: the request fields to send. */
export const IMPORT_CONFIRM_WORDING: OrgYamlSaveChecks['howToConfirm'] = {
  lockout: 'send "allowSelfLockout": true to save it anyway',
  consumer: 'To confirm, send "allowConsumerDomain": true.',
  offHostKey: offHostKeyImportRefusal,
};

/** A page's wording: it shows a confirmation control with the refusal. */
export const PAGE_CONFIRM_WORDING: OrgYamlSaveChecks['howToConfirm'] = {
  lockout: 'confirm to save it anyway',
  consumer: 'Confirm to allow it.',
  offHostKey: (llm, stored) => offHostKeyImportRefusal(llm, stored)?.replace('send "allowOffHostKey": true', 'confirm') ?? null,
};

/**
 * Why `branding` can't be saved: it names an uploaded image ("asset:logo")
 * that the org hasn't uploaded, which would serve a broken one. Null when it
 * can. Not confirmable: upload the image or name another. A ref `storedBranding`
 * already names isn't checked: that config already serves the broken image, and
 * refusing would only block edits that don't touch it.
 */
export async function missingBrandAssetRefusal(
  orgId: string,
  branding: { logoUrl?: string; faviconUrl?: string },
  storedBranding?: { logoUrl?: string; faviconUrl?: string } | null,
): Promise<string | null> {
  const named = BRAND_ASSET_KINDS.filter(
    (kind) => branding[`${kind}Url`] === brandAssetRef(kind) && storedBranding?.[`${kind}Url`] !== brandAssetRef(kind),
  );
  if (named.length === 0) return null;
  const assets = await getLatestBrandAssetInfo(orgId);
  const missing = named.filter((kind) => !assets[kind]);
  return missing.length > 0 ? `Upload a ${missing.join(' and a ')} before using an uploaded one.` : null;
}

/** The first check that refuses saving `config` over `stored`, or null when none does. */
export async function orgYamlSaveRefusal({ orgId, email, config, stored, confirmed, howToConfirm }: OrgYamlSaveChecks): Promise<OrgYamlSaveRefusal | null> {
  // First, as it can't be confirmed: confirming the others would only lead to it.
  const storedBranding = stored && readStoredOrgConfig(stored).sections.branding;
  const missingAsset = await missingBrandAssetRefusal(
    orgId,
    config.org.branding,
    storedBranding && !(storedBranding instanceof OrgConfigError) ? storedBranding : null,
  );
  if (missingAsset) return { error: missingAsset };
  // A stored config's domain list is the only way in (no env fallback once
  // anything is saved), so a typo here would lock everyone out, the admin
  // included, with no way back but the database.
  const domains = configAllowedEmailDomains(config);
  // A consumer domain the stored policy already allows isn't asked again, so an export
  // re-imports as it is (as for a stored off-host key), even if it was stored unconfirmed.
  const storedOrg = stored && readStoredOrgConfig(stored).sections.org;
  const alreadyAllowed = storedOrg && !(storedOrg instanceof OrgConfigError) ? storedOrg.allowedEmailDomains : [];
  const consumer = consumerDomainSaveRefusal(domains, { allowConsumerDomain: confirmed.allowConsumerDomain === true, alreadyAllowed, howToConfirm: howToConfirm.consumer });
  if (consumer) {
    return { error: consumer.message, consumerDomains: consumer.consumerDomains, confirm: 'allowConsumerDomain' };
  }
  if (!confirmed.allowSelfLockout && !isAllowedEmailDomain(email, domains)) {
    return {
      error: domains.length === 0
        ? `This config sets no org.allowedEmailDomains, so nobody could sign in, including you (${email}). Add your domain, or ${howToConfirm.lockout}.`
        : `Your email (${email}) is not on org.allowedEmailDomains (${domains.join(', ')}), so you could not sign in after saving. Add your domain, or ${howToConfirm.lockout}.`,
      confirm: 'allowSelfLockout',
    };
  }
  // The rest of what Company & sign-in checks: a sign-in method must still
  // be offered once this is the stored policy.
  if (!confirmed.allowSelfLockout) {
    const lockout = await findSelfLockout(email, { org: config.org.org, auth: config.org.auth }, process.env, (ref) => resolveSecretRef(ref, orgId), config.org.email, orgId);
    if (lockout) return { error: `${lockout} Fix it, or ${howToConfirm.lockout}.`, confirm: 'allowSelfLockout' };
  }
  // What Settings → Admin → LLM checks. Without an llm section, the
  // deployment's own org runs on the deployment's env; any other org has no LLM.
  const storedLlm = storedLlmSection(stored);
  if (config.org.llm) {
    // Asked per provider (the top level, then each llm.providers[] entry), each against its stored pairing.
    const offHostRefusal = (llm: LlmSection, storedSection: LlmSection | null) => (confirmed.allowOffHostKey ? null : howToConfirm.offHostKey(llm, storedSection));
    // A stored keyless section kept as it is doesn't block the rest of the file (its runs already fail closed).
    const issue = await llmSaveIssue(orgId, config.org.llm, storedLlm, offHostRefusal, { keepStoredKeyless: true });
    if (issue) {
      return {
        error: 'Invalid org config',
        issues: [{ file: 'org.yaml', path: `llm.${issue.path}`, message: issue.message }],
        // Only the off-host key can be confirmed; every other LLM issue needs a fix.
        ...(issue.offHost && { confirm: 'allowOffHostKey' as const }),
      };
    }
  } else if (storedLlm && usesDeploymentSettings(orgId)) {
    // Dropping a stored section moves every run onto the deployment's key; a missing one fails them all.
    const missingKey = missingEnvKeyMessage(resolveLlmProviderConfig(undefined, orgId).apiKeyRef, false, 'Keep the llm section');
    if (missingKey) {
      return {
        error: 'Invalid org config',
        issues: [{ file: 'org.yaml', path: 'llm', message: `This config drops the stored llm section, so runs would use the deployment's key. ${missingKey}` }],
      };
    }
  }
  return null;
}
