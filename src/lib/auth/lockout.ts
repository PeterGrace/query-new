import { emailEnvFor, emailSender } from '@/lib/email/settings';
import type { AuthSections, EmailSection } from '@/lib/org-config/schema';
import { usesDeploymentSettings } from '@/lib/orgs/platform';
import { resolveAuthSettings } from './config';
import { getEnabledProviders } from './providers';
import { isAllowedEmailDomain } from './validation';

type Env = Record<string, string | undefined>;

/**
 * Why saving `next` (a config's sign-in sections) would lock out the admin
 * saving it, or null when it wouldn't. Locked out = their email's domain isn't
 * allowed, or no sign-in method would be offered at all (every configured one
 * left out: a secret that doesn't resolve, trusted-header without the
 * deployment's AUTH_TRUSTED_HEADER, dev login in production, email-link with
 * no sender in `emailSection` (the saved config's) or the env, or without the
 * deployment's AUTH_URL (or NEXTAUTH_URL)). Every method admits exactly the
 * allowed domains, so with the domain allowed any method offered is one they
 * can use. Resolves secrets the way sign-in does, so a secret that can't be
 * read right now counts as missing: this fails closed.
 * `orgId` is the org whose policy is saved: only the deployment's own org may
 * count on the AUTH_* env providers when `next` lists none.
 *
 * For every path that replaces the stored sign-in policy (Company & sign-in,
 * restoring a version, onboarding), because after such a save the stored
 * config is the only way in.
 */
export async function findSelfLockout(
  email: string,
  next: AuthSections,
  env: Env,
  resolveSecret: (ref: string) => Promise<string>,
  emailSection: EmailSection | undefined,
  orgId: string,
): Promise<string | null> {
  const domains = next.org.allowedEmailDomains;
  if (!isAllowedEmailDomain(email, domains)) {
    return domains.length === 0
      ? `No email domain would be allowed to sign in, so nobody could, including you (${email}).`
      : `Your email (${email}) is not on the allowed domains (${domains.join(', ')}), so you could not sign in after saving.`;
  }
  // As sign-in will decide once this config is stored (getEmailStatus); an
  // unusable env sender counts as none.
  const isEmailConfigured = async () => {
    try {
      return emailSender(emailSection, emailEnvFor(orgId, env)) !== null;
    } catch {
      return false;
    }
  };
  const settings = await resolveAuthSettings(
    next,
    env,
    resolveSecret,
    isEmailConfigured,
    usesDeploymentSettings(orgId) ? {} : { orgOnly: true },
  );
  // Counted as sign-in builds them: an env Entra provider with a multi-tenant
  // issuer resolves but gets no sign-in button.
  if (getEnabledProviders(settings.providers).length === 0) {
    const reasons = [...settings.warnings];
    // Only a multi-tenant Entra issuer resolves without being offered.
    if (settings.providers.length > 0) reasons.push('a multi-tenant Microsoft Entra ID issuer is not offered');
    const why = reasons.length > 0 ? ` (${reasons.join('; ')})` : '';
    return `No sign-in method would be available after saving${why}, so nobody could sign in, including you.`;
  }
  return null;
}
