import type { HostContext } from './bridge';

/** The tokens theme.css defines as --qn-*, which the org's theme may override. */
export const THEME_TOKENS = new Set([
  'background', 'foreground', 'card', 'card-foreground', 'primary', 'primary-foreground',
  'secondary', 'secondary-foreground', 'muted', 'muted-foreground', 'accent', 'accent-foreground',
  'border', 'input', 'ring', 'chart-1', 'chart-2', 'chart-3', 'chart-4', 'chart-5', 'chart-6',
  'danger', 'success', 'warning',
]);

type Style = Pick<CSSStyleDeclaration, 'setProperty' | 'removeProperty'>;

let applied: string[] = [];

/**
 * Sets the org's overrides for the current theme as inline --qn-* properties
 * on <html> (`style`), so they outrank theme.css, after clearing the last
 * theme's. Like the host, light overrides skip vibe and dark ones apply only
 * to dark. Names the kit has no token for are ignored; the host's
 * `destructive` is the kit's `danger`.
 */
export function applyThemeTokens(style: Style, ctx: Pick<HostContext, 'theme' | 'tokens'>) {
  for (const prop of applied) style.removeProperty(prop);
  applied = [];
  const vars = ctx.theme === 'light' ? ctx.tokens?.light : ctx.theme === 'dark' ? ctx.tokens?.dark : undefined;
  for (const [name, value] of Object.entries(vars ?? {})) {
    const token = name === 'destructive' ? 'danger' : name;
    if (!THEME_TOKENS.has(token) || typeof value !== 'string') continue;
    style.setProperty('--qn-' + token, value);
    applied.push('--qn-' + token);
  }
}
