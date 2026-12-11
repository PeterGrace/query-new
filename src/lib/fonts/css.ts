import {
  EMPTY_FONT_SELECTION,
  FONT_FORMAT_BY_MEDIA_TYPE,
  type CustomFontSummary,
  type FontSelection,
} from './types';

/**
 * Turns the uploaded-font catalog plus the viewer's selection into the CSS the
 * page injects. Pure so it can be unit-tested and so the boot script in the
 * root layout can replay a cached copy before React hydrates.
 *
 * The output has two parts:
 *   1. one `@font-face` per uploaded face — for *every* family, not just the
 *      selected one, so the Settings previews render; browsers only download a
 *      face once something on the page uses it.
 *   2. custom properties the app's stylesheet reads: `--font-app-sans` feeds
 *      Tailwind's `--font-sans` (see globals.css), and `--font-app-heading`
 *      applies to semantic headings only when a heading family is chosen.
 */

/** localStorage key for the per-browser selection. */
export const FONT_SELECTION_STORAGE_KEY = 'query-new-fonts';
/** localStorage key for the last generated stylesheet, replayed before hydration. */
export const FONT_CSS_STORAGE_KEY = 'query-new-fonts-css';
/** `id` of the `<style>` element the boot script creates and the provider owns. */
export const FONT_STYLE_ELEMENT_ID = 'query-new-custom-fonts';
/** The custom property globals.css folds into `--font-sans`. */
export const BODY_FONT_PROPERTY = '--font-app-sans';
export const HEADING_FONT_PROPERTY = '--font-app-heading';

export function fontFileUrl(id: string): string {
  return `/api/fonts/${encodeURIComponent(id)}/file`;
}

/** Quotes a family name for CSS. Names are validated on upload; this is belt-and-braces. */
export function cssFamilyName(family: string): string {
  return `"${family.replace(/["\\]/g, '')}"`;
}

/** Families that exist in the catalog, in first-seen order. */
export function familiesOf(fonts: CustomFontSummary[]): string[] {
  const seen: string[] = [];
  for (const font of fonts) {
    if (!seen.includes(font.family)) seen.push(font.family);
  }
  return seen;
}

export function fontFaceRule(font: CustomFontSummary): string {
  const format = FONT_FORMAT_BY_MEDIA_TYPE[font.media_type];
  return [
    '@font-face {',
    `  font-family: ${cssFamilyName(font.family)};`,
    `  src: url("${fontFileUrl(font.id)}") format("${format}");`,
    `  font-weight: ${font.weight};`,
    `  font-style: ${font.style};`,
    '  font-display: swap;',
    '}',
  ].join('\n');
}

/**
 * Drops selections that point at families no longer in the catalog, so a
 * deleted font never leaves the app claiming a family that can't load.
 */
export function reconcileSelection(
  selection: FontSelection,
  fonts: CustomFontSummary[],
): FontSelection {
  const families = familiesOf(fonts);
  return {
    body: selection.body && families.includes(selection.body) ? selection.body : null,
    heading: selection.heading && families.includes(selection.heading) ? selection.heading : null,
  };
}

export function buildFontCss(fonts: CustomFontSummary[], selection: FontSelection): string {
  const parts = fonts.map(fontFaceRule);

  const vars: string[] = [];
  if (selection.body) vars.push(`  ${BODY_FONT_PROPERTY}: ${cssFamilyName(selection.body)};`);
  if (selection.heading) {
    vars.push(`  ${HEADING_FONT_PROPERTY}: ${cssFamilyName(selection.heading)};`);
  }
  if (vars.length) parts.push(`:root {\n${vars.join('\n')}\n}`);

  if (selection.heading) {
    parts.push(`h1, h2, h3, h4, h5, h6 {\n  font-family: var(${HEADING_FONT_PROPERTY});\n}`);
  }

  return parts.join('\n\n');
}

export function parseStoredSelection(raw: string | null): FontSelection {
  if (!raw) return EMPTY_FONT_SELECTION;
  try {
    const parsed = JSON.parse(raw) as Partial<FontSelection> | null;
    if (!parsed || typeof parsed !== 'object') return EMPTY_FONT_SELECTION;
    return {
      body: typeof parsed.body === 'string' && parsed.body ? parsed.body : null,
      heading: typeof parsed.heading === 'string' && parsed.heading ? parsed.heading : null,
    };
  } catch {
    return EMPTY_FONT_SELECTION;
  }
}

/**
 * The inline script the root layout runs before paint. It replays the cached
 * stylesheet so a chosen font doesn't flash to Geist on every navigation; the
 * provider replaces the contents once the catalog has been fetched.
 */
export const FONT_BOOT_SCRIPT = `(function() {
  try {
    var css = localStorage.getItem(${JSON.stringify(FONT_CSS_STORAGE_KEY)});
    if (!css) return;
    var el = document.createElement('style');
    el.id = ${JSON.stringify(FONT_STYLE_ELEMENT_ID)};
    el.textContent = css;
    document.head.appendChild(el);
  } catch (e) {}
})();`;
