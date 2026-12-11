// Consumer (personal) email domains: anyone can get an address there, so
// allowing one as a sign-in domain admits the public, not a company. Company &
// sign-in (src/app/api/admin/company/route.ts) and the onboarding draft review
// (src/lib/onboarding/apply.ts) never prefill one and save one only when the
// admin confirms. Pure, so client components can import it.
//
// Not exhaustive: the common free-mail providers. Extend it here; the families
// below cover a provider's country domains (gmx.de, yahoo.co.uk, yandex.ru).

const CONSUMER_EMAIL_DOMAINS: ReadonlySet<string> = new Set([
  'gmail.com',
  'googlemail.com',
  'outlook.com',
  'hotmail.com',
  'live.com',
  'msn.com',
  'yahoo.com',
  'ymail.com',
  'rocketmail.com',
  'icloud.com',
  'me.com',
  'mac.com',
  'proton.me',
  'protonmail.com',
  'protonmail.ch',
  'pm.me',
  'aol.com',
  'mail.com',
  'zoho.com',
  'fastmail.com',
  'hey.com',
  'tutanota.com',
  'tuta.io',
  'mail.ru',
  'web.de',
  't-online.de',
  'qq.com',
  '163.com',
  '126.com',
  'naver.com',
]);

/**
 * Providers with a domain per country: the name, then .com, .net, a country code, or
 * a country's second level (co.uk, com.br). Country codes companies use as
 * generic TLDs (io, ai, ...) and gTLDs (dev, app) are left out: live.dev can be a company.
 */
const CONSUMER_FAMILIES = /^(gmx|yandex|yahoo|hotmail|outlook|live)\.(com|net|(co|com|net)\.[a-z]{2}|(?!(io|ai|co|me|tv|sh|so|gg|ly|to|fm)$)[a-z]{2})$/;

/** Whether `domain` (bare, any case) is a consumer email domain. */
export function isConsumerEmailDomain(domain: string): boolean {
  const d = domain.trim().toLowerCase();
  return CONSUMER_EMAIL_DOMAINS.has(d) || CONSUMER_FAMILIES.test(d);
}

/** The allowed domains a first version starts with for this admin: their own, unless it's a consumer one (boss@gmail.com). */
export function initialEmailDomains(adminEmail: string): string[] {
  const own = adminEmail.split('@')[1];
  return isConsumerEmailDomain(own) ? [] : [own];
}

/** Why saving `domains` needs the admin's confirmation, or null when none is a consumer domain. */
function consumerDomainRefusal(domains: string[], howToConfirm: string): { consumerDomains: string[]; message: string } | null {
  const consumerDomains = domains.filter(isConsumerEmailDomain);
  if (consumerDomains.length === 0) return null;
  const list = consumerDomains.join(', ');
  return {
    consumerDomains,
    message: `${list} ${consumerDomains.length > 1 ? 'are consumer email domains' : 'is a consumer email domain'}: anyone with an address on ${list} could sign in. ${howToConfirm}`,
  };
}

/**
 * The consumer-domain check every admin save of a sign-in policy runs
 * (Company & sign-in, the org config import, a restore that changes sign-in,
 * an onboarding draft's apply), on the domains it would store: the refusal,
 * unless the admin confirmed it with allowConsumerDomain. `alreadyAllowed`
 * (the stored policy's domains) are not asked again: the import and restore
 * pass them, so re-saving the stored policy needs no confirmation. The pack
 * bootstrap sync doesn't run it: the pack is deploy-controlled. `howToConfirm`
 * ends the message: the import names its request field instead.
 */
export function consumerDomainSaveRefusal(
  domains: readonly string[],
  {
    allowConsumerDomain,
    alreadyAllowed = [],
    howToConfirm = 'Confirm to allow it anyway.',
  }: { allowConsumerDomain?: boolean; alreadyAllowed?: readonly string[]; howToConfirm?: string },
): { consumerDomains: string[]; message: string } | null {
  if (allowConsumerDomain === true) return null;
  const stored = new Set(alreadyAllowed.map((d) => d.trim().toLowerCase()));
  return consumerDomainRefusal(domains.filter((d) => !stored.has(d.trim().toLowerCase())), howToConfirm);
}
