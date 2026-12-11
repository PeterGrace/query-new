import { SINGLE_ORG_ID } from '@/lib/db/schema';
import type { HostPolicy } from '@/lib/net/host-policy';

// The deployment's environment (process.env) and its declared pack
// (ORG_CONFIG_PACK) are the deployment's own org's settings: its warehouse,
// dbt repo and connector credentials, Slack workspace, prompts, branding,
// sign-in, LLM provider and key (the code-default apiKeyRef), model overrides
// (AGENT_MODEL, CLASSIFIER_MODEL) and email sender. Only that org falls back to
// them where it has nothing saved; every other org gets only what it saved in
// Settings (DAT-1299), with no exceptions (DAT-1420): with no LLM or email set
// up, those features fail closed and name the settings page.
//
// What stays platform infrastructure, read for every org because it is the
// deployment itself rather than any org's settings: DATABASE_URL / DATABASE_SSL,
// AUTH_SECRET, AUTH_URL / APP_URL, ENCRYPTION_SECRET (the org secrets' key),
// MULTI_TENANT, SIGN_UP, AUTH_TRUSTED_HEADER and the other sign-in plumbing of the
// sign-in org, and the runtime limits and switches (timeouts, AGENT_MAX_TOKENS,
// AGENT_CODEMODE). Sign-in emails are still sent by the deployment's org until
// the org is known before sign-in (DAT-1291).

/**
 * Whether users may act in orgs other than the deployment's own (DAT-1368).
 * Off by default. A multi-tenant deployment turns it on, typically where
 * sign-in is limited to the company's domain and sign-up is closed (isSignUpOpen
 * decides who may create an account). Read per call, so tests and a changed
 * env apply without a restart.
 */
export function isMultiTenant(): boolean {
  return process.env.MULTI_TENANT === 'true';
}

/**
 * Whether anyone may create an account by signing in (DAT-1371): multi-tenant
 * with SIGN_UP=open. Off by default (DAT-1460): a multi-tenant deployment then
 * admits only its sign-in policy, members of another org and people with an
 * open invitation. Read per call, like isMultiTenant.
 */
export function isSignUpOpen(): boolean {
  return isMultiTenant() && process.env.SIGN_UP === 'open';
}

/**
 * Whether `orgId` may fall back to the deployment's env and declared pack: only
 * the deployment's own org. Every env fallback is decided here, so a caller
 * that lost its org (an untyped job payload, a cast) throws rather than being
 * quietly treated as some org (DAT-1431).
 */
export function usesDeploymentSettings(orgId: string): boolean {
  if (typeof orgId !== 'string') throw new TypeError('usesDeploymentSettings: the org is required');
  return orgId === SINGLE_ORG_ID;
}

/**
 * Which hosts `orgId`'s warehouse connections may reach (DAT-1572). Private
 * networks only in a single-tenant install, where they are the normal case,
 * and for the deployment's own org; never for a tenant of a multi-tenant one
 * (DAT-1565 tracks that). Loopback, link-local and metadata addresses are
 * refused for every org whatever this says (src/lib/net/host-policy.ts).
 */
export function hostPolicyForOrg(orgId: string): HostPolicy {
  return { allowPrivate: !isMultiTenant() || usesDeploymentSettings(orgId) };
}
