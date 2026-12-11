import { brandAssetRef } from './brand-asset-ref';
import { isSafeCssValue } from './css-value';
import type { BrandingSections, OrgConfig } from './schema';

// Branding: the product's name and look, and the company the UI names. The
// root layout resolves it once per render and hands it to client components
// through BrandingProvider (src/hooks/useBranding.tsx); server code calls
// getBranding() (./get-branding).
//
// Pure (type-only schema import) so client components can import it.

export interface Branding {
  /**
   * 'default' = no org config is saved: query.new's own values, naming the
   * company of the pack ORG_CONFIG_PACK declares, if any (unconfiguredBranding).
   * 'fallback' = the config couldn't be read and none was read before:
   * neutral values that name no company (getBranding).
   */
  source: 'org-config' | 'default' | 'fallback';
  productName: string;
  /** Company name, as in "Anyone at <companyName> with the link". Null = unnamed. */
  companyName: string | null;
  /** Page description meta tag. */
  description: string;
  /** Linked from the User-Agent of web fetches. */
  websiteUrl: string | null;
  /** An https URL, or BRAND_LOGO_PATH for the uploaded logo. */
  logoUrl: string | null;
  /** An https URL, or BRAND_ICON_PATH for the uploaded favicon. */
  faviconUrl: string | null;
  fontFamily: string | null;
  theme: { light: Record<string, string>; dark: Record<string, string> };
  /** Chart series colours; empty = the built-in palette (src/lib/charts/config.ts). */
  chartPalette: string[];
}

// Only checked for shape: the branding read (OrgYamlBrandingSchema) doesn't validate `connections`.
function hasSnowflakeDefault(connections: unknown): boolean {
  if (!connections || typeof connections !== 'object') return false;
  return Object.values(connections).some((c) => c && typeof c === 'object' && c.default === true && c.type === 'snowflake');
}

function descriptionFor(hasWarehouse: boolean): string {
  return `Analytics agent for exploring and visualizing ${hasWarehouse ? 'Snowflake ' : ''}data`;
}

// Fallback values until an org config is saved. They name no company: a new
// install isn't anyone's yet. productName matches the schema default (pinned
// in branding.test.ts).
export const DEFAULT_BRANDING: Branding = {
  source: 'default',
  productName: 'query.new',
  companyName: null,
  description: descriptionFor(true),
  websiteUrl: 'https://query.new',
  logoUrl: null,
  faviconUrl: null,
  fontFamily: null,
  theme: { light: {}, dark: {} },
  chartPalette: [],
};

/**
 * Branding while nothing is saved: the defaults, with the company name of
 * `declaredPack` (getDeclaredPackConfig), as sign-in's env fallback names it
 * (src/lib/auth/config.ts).
 */
export function unconfiguredBranding(declaredPack?: OrgConfig): Branding {
  return { ...structuredClone(DEFAULT_BRANDING), companyName: declaredPack?.org.org.displayName ?? null };
}

/**
 * Branding for `cfg`, the saved config or just its branding sections
 * (getOrgBrandingSections), otherwise the defaults. Within a saved config,
 * anything unset stays unset (no company name, no logo) rather than falling
 * back to a pack's.
 */
export function resolveBranding(cfg?: OrgConfig | BrandingSections): Branding {
  if (!cfg) return structuredClone(DEFAULT_BRANDING);
  const { org, branding, warehouse, connections } = 'semantic' in cfg ? cfg.org : cfg;
  return {
    source: 'org-config',
    productName: branding.productName,
    companyName: org.displayName ?? null,
    description: descriptionFor(Boolean(warehouse) || hasSnowflakeDefault(connections)),
    websiteUrl: branding.websiteUrl ?? null,
    logoUrl: branding.logoUrl === brandAssetRef('logo') ? BRAND_LOGO_PATH : (branding.logoUrl ?? null),
    faviconUrl: branding.faviconUrl === brandAssetRef('favicon') ? BRAND_ICON_PATH : (branding.faviconUrl ?? null),
    fontFamily: branding.fontFamily ?? null,
    theme: { light: { ...branding.theme?.light }, dark: { ...branding.theme?.dark } },
    chartPalette: [...branding.chartPalette],
  };
}

export function capitalize(text: string): string {
  return text.charAt(0).toUpperCase() + text.slice(1);
}

/** Who an org-wide share reaches: "everyone at Acme". */
export function orgAudience(b: Branding): string {
  return b.companyName ? `everyone at ${b.companyName}` : 'everyone in your organization';
}

/** Who can open an app link: "anyone at Acme". */
export function companyAudience(b: Branding): string {
  return b.companyName ? `anyone at ${b.companyName}` : 'anyone in your organization';
}

/** User-Agent of the agent's web fetches: "Mozilla/5.0 (compatible; query-new/1.0; +https://query.new)". */
export function userAgent(b: Branding): string {
  const token = b.productName.toLowerCase().replace(/[^a-z0-9]+/g, '-').replace(/^-+|-+$/g, '') || 'analytics-agent';
  // Parentheses would end the User-Agent comment early.
  const site = b.websiteUrl?.replace(/\(/g, '%28').replace(/\)/g, '%29');
  return `Mozilla/5.0 (compatible; ${token}/1.0${site ? `; +${site}` : ''})`;
}

// The Query "Q" mark (QueryMark in src/components/brand/QueryLogo.tsx), served
// by BRAND_ICON_PATH so the favicon needs no static file (the standalone build
// ships no public/ directory) and a configured faviconUrl replaces it outright;
// a file-based app/icon.svg would always be listed first. White on a black
// tile, so it reads on light and dark browser tabs alike.
export const DEFAULT_FAVICON_SVG =
  '<svg width="32" height="32" viewBox="-8 -8 96 96" fill="none" xmlns="http://www.w3.org/2000/svg">' +
  '<rect x="-8" y="-8" width="96" height="96" rx="20" fill="black"/>' +
  '<path d="M47.8773 8H32.1083L23.5541 16.5641H56.4314L47.8773 8ZM15 25.1282V46.2933L23.5541 54.8574V16.5641L15 25.1282ZM64.9568 25.1426L56.4459 16.5497V54.8718L64.9568 46.2933V25.1426ZM56.4459 54.8718H23.5685L32.1227 63.4359H39.3376H47.8917L56.4459 72H65V63.4359H56.4459V54.8718Z" fill="white"/>' +
  '</svg>';

/**
 * The favicon's stable URL (src/app/brand-icon/route.ts): the default mark,
 * the uploaded favicon, or a redirect to the configured faviconUrl. A real URL rather than a data:
 * URL, so link unfurlers and connectors that fetch the icon get one.
 */
export const BRAND_ICON_PATH = '/brand-icon';

/**
 * The uploaded logo (branding.logoUrl "asset:logo"). On the favicon's path, so
 * it shares its exemption from the login redirect (src/proxy.ts).
 */
export const BRAND_LOGO_PATH = `${BRAND_ICON_PATH}?asset=logo`;

/** The custom property globals.css reads between a user-chosen font and Geist. */
export const ORG_FONT_PROPERTY = '--font-org-sans';

/**
 * The schema's CSS value rules (cssValue in ./schema.ts), re-checked here
 * because this module can't import the schema without shipping zod to the
 * client: nothing that closes the declaration, rule or element, and no open
 * comment or string that would swallow what follows.
 *
 * The theme overrides (custom-property names without "--") the schema would
 * accept; the rest are dropped. Used for the root layout's <style> element and
 * for the tokens workflow apps receive (appThemeTokens).
 */
export function safeThemeVars(vars: Record<string, string>): Record<string, string> {
  return Object.fromEntries(Object.entries(vars).filter(([name, value]) => /^[a-z0-9-]+$/.test(name) && isSafeCssValue(value)));
}

/**
 * CSS the root layout inlines for the theme and font overrides; '' when there
 * are none. Selectors outrank globals.css's `:root` / `.dark` without
 * depending on stylesheet order; the light overrides skip `.vibe` so a user
 * who picked the vibe theme keeps it. Values the schema would reject are
 * dropped rather than written into the <style> element.
 */
export function brandingStyleSheet(b: Branding): string {
  const decls = (vars: Record<string, string>) =>
    Object.entries(safeThemeVars(vars))
      .map(([name, value]) => `--${name}: ${value};`)
      .join(' ');
  const rules: string[] = [];
  if (b.fontFamily && isSafeCssValue(b.fontFamily)) rules.push(`html { ${ORG_FONT_PROPERTY}: ${b.fontFamily}; }`);
  const light = decls(b.theme.light);
  if (light) rules.push(`html:not(.dark):not(.vibe) { ${light} }`);
  const dark = decls(b.theme.dark);
  if (dark) rules.push(`html.dark { ${dark} }`);
  return rules.join('\n');
}
