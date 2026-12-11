import { isDeepStrictEqual } from 'node:util';
import { isMap, isScalar, parseDocument, type Document, type YAMLMap } from 'yaml';
import { z } from 'zod';
import { OrgYamlSchema, type OrgYaml } from './schema';

// The fields Settings → Admin → Branding edits: branding.productName, logoUrl,
// faviconUrl and theme, and the org.yaml edit that writes them. Every other
// key of `branding` (fontFamily, websiteUrl, chartPalette) and every other
// section keeps whatever the stored file says.

const BrandingSectionSchema = OrgYamlSchema.shape.branding.unwrap();
const ThemeSchema = BrandingSectionSchema.shape.theme.unwrap();

/** What the form sends. Strict, like saving; an empty theme mode is the same as none. */
export const BrandingFormSchema = z.strictObject({
  productName: BrandingSectionSchema.shape.productName,
  logoUrl: BrandingSectionSchema.shape.logoUrl,
  faviconUrl: BrandingSectionSchema.shape.faviconUrl,
  theme: z.strictObject({
    light: ThemeSchema.shape.light.unwrap().default({}),
    dark: ThemeSchema.shape.dark.unwrap().default({}),
  }),
});
export type BrandingForm = z.infer<typeof BrandingFormSchema>;

type ThemeMode = keyof BrandingForm['theme'];
const THEME_MODES: ThemeMode[] = ['light', 'dark'];

/** The form's view of a stored, validated branding section. */
export function brandingFormFromSection(branding: OrgYaml['branding']): BrandingForm {
  return {
    productName: branding.productName,
    logoUrl: branding.logoUrl,
    faviconUrl: branding.faviconUrl,
    theme: { light: { ...branding.theme?.light }, dark: { ...branding.theme?.dark } },
  };
}

export class BrandingYamlEditError extends Error {
  constructor(message: string) {
    super(message);
    this.name = 'BrandingYamlEditError';
  }
}

/** The `branding` mapping, created when absent (or null). */
function brandingMap(doc: Document): YAMLMap {
  const existing = doc.get('branding', true);
  if (isMap(existing)) return existing as YAMLMap;
  if (existing !== undefined && !(isScalar(existing) && existing.value === null)) {
    throw new BrandingYamlEditError("The stored branding section isn't a mapping; fix it through the org config import first");
  }
  const map = doc.createNode({}) as YAMLMap;
  doc.set('branding', map);
  return map;
}

/** Sets a scalar key in place (keeping its quoting and comment), adds it, or deletes it for undefined. */
function setKey(map: YAMLMap, key: string, value: string | undefined): void {
  if (value === undefined) map.delete(key);
  else map.set(key, value);
}

/** Sets a string map key by key, so the entries that stay keep their comments; deleted when empty. */
function setRecord(doc: Document, parent: YAMLMap, key: string, record: Record<string, string>): void {
  const entries = Object.entries(record);
  if (entries.length === 0) {
    parent.delete(key);
    return;
  }
  const existing = parent.get(key, true);
  if (!isMap(existing)) {
    parent.set(key, doc.createNode(record));
    return;
  }
  const map = existing as YAMLMap;
  for (const pair of [...map.items]) {
    const name = isScalar(pair.key) ? String(pair.key.value) : null;
    if (name === null) continue;
    if (!(name in record)) map.delete(pair.key);
  }
  for (const [name, value] of entries) map.set(name, value);
}

/**
 * `orgYaml` with the branding fields the form changed from `current` (what
 * the stored file parses to) set to `form`, and nothing else changed:
 * comments, quoting and the other keys and sections are kept, and a field the
 * form left alone isn't rewritten (a URL stays as typed, not as normalized).
 * Validates nothing beyond YAML syntax: saving the result runs the strict org
 * config validation.
 */
export function setBrandingInOrgYaml(orgYaml: string, form: BrandingForm, current: BrandingForm): string {
  const doc = parseDocument(orgYaml);
  if (doc.errors.length > 0) {
    throw new BrandingYamlEditError(`The stored org.yaml isn't valid YAML (${doc.errors[0].message}); fix it through the org config import first`);
  }
  if (doc.contents !== null && !isMap(doc.contents)) {
    throw new BrandingYamlEditError("The stored org.yaml isn't a mapping; fix it through the org config import first");
  }

  const changed = (key: keyof BrandingForm) => !isDeepStrictEqual(form[key], current[key]);
  if (!(['productName', 'logoUrl', 'faviconUrl', 'theme'] as const).some(changed)) return orgYaml;

  const branding = brandingMap(doc);
  if (changed('productName')) setKey(branding, 'productName', form.productName);
  if (changed('logoUrl')) setKey(branding, 'logoUrl', form.logoUrl);
  if (changed('faviconUrl')) setKey(branding, 'faviconUrl', form.faviconUrl);
  if (changed('theme')) {
    const hasTheme = THEME_MODES.some((mode) => Object.keys(form.theme[mode]).length > 0);
    if (!hasTheme) {
      branding.delete('theme');
    } else {
      const existing: unknown = branding.get('theme', true);
      let theme: YAMLMap;
      if (isMap(existing)) {
        theme = existing as YAMLMap;
      } else {
        theme = doc.createNode({}) as YAMLMap;
        branding.set('theme', theme);
      }
      for (const mode of THEME_MODES) {
        if (!isDeepStrictEqual(form.theme[mode], current.theme[mode])) setRecord(doc, theme, mode, form.theme[mode]);
      }
    }
  }
  if (branding.items.length === 0) doc.delete('branding');

  // Without these, untouched flow sequences ([a, b]) would be reprinted as
  // [ a, b ], and long strings folded onto two lines.
  return doc.toString({ flowCollectionPadding: false, lineWidth: 0 });
}
