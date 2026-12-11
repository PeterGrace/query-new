import { resolveBranding } from '@/lib/org-config/branding';
import type { PromptConfig } from './types';

/** The product's name as the prompts say it: `branding.productName`, "query.new" with no saved config. */
export function productName(cfg: PromptConfig): string {
  return resolveBranding(cfg).productName;
}

/**
 * Whether the org's theme sets the accent (`primary`), which workflow apps
 * receive through the bridge (appThemeTokens), so the default theme's accent
 * colours no longer describe it.
 */
export function hasCustomAccent(cfg: PromptConfig): boolean {
  const { theme } = resolveBranding(cfg);
  return 'primary' in theme.light || 'primary' in theme.dark;
}
