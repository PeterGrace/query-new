import { readFileSync } from 'node:fs';
import { join } from 'node:path';
import { describe, expect, it } from 'vitest';
import { parseOrgConfigFiles } from './loader';
import { BrandingFormSchema, brandingFormFromSection, BrandingYamlEditError, setBrandingInOrgYaml, type BrandingForm } from './branding-form';

const PACK_ORG_YAML = readFileSync(join(process.cwd(), 'src/lib/org-config/__fixtures__/packs/example/org.yaml'), 'utf8');

function formOf(orgYaml: string): BrandingForm {
  return brandingFormFromSection(parseOrgConfigFiles({ orgYaml }).org.branding);
}

function edit(orgYaml: string, changes: Partial<BrandingForm>): string {
  const current = formOf(orgYaml);
  return setBrandingInOrgYaml(orgYaml, { ...current, ...changes }, current);
}

const ACME = [
  '# Acme config',
  'org:',
  '  id: acme',
  'branding:',
  '  productName: Acme Q # shown in the header',
  '  logoUrl: "https://CDN.acme.com/logo.png"',
  '  chartPalette: [red, blue]',
  '  theme:',
  '    light:',
  '      primary: "#0B5FFF" # brand blue',
  '      accent: "#eee"',
  '',
].join('\n');

describe('setBrandingInOrgYaml', () => {
  it('leaves the example pack byte-identical when nothing changed', () => {
    expect(setBrandingInOrgYaml(PACK_ORG_YAML, formOf(PACK_ORG_YAML), formOf(PACK_ORG_YAML))).toBe(PACK_ORG_YAML);
  });

  it('edits only the product name of the example pack, keeping everything else', () => {
    const out = edit(PACK_ORG_YAML, { productName: 'Insights' });
    expect(parseOrgConfigFiles({ orgYaml: out }).org.branding.productName).toBe('Insights');
    const changed = out.split('\n').filter((line, i) => line !== PACK_ORG_YAML.split('\n')[i]);
    expect(changed).toHaveLength(1);
    expect(changed[0]).toMatch(/productName: Insights/);
  });

  it('keeps comments, quoting, other keys and fields the form left alone', () => {
    const out = edit(ACME, { productName: 'Acme Insights', faviconUrl: 'asset:favicon' });
    expect(out).toContain('# Acme config');
    expect(out).toContain('productName: Acme Insights # shown in the header');
    // Not normalized to lower case: the form didn't change it.
    expect(out).toContain('logoUrl: "https://CDN.acme.com/logo.png"');
    expect(out).toContain('chartPalette: [red, blue]');
    expect(out).toContain('primary: "#0B5FFF" # brand blue');
    expect(parseOrgConfigFiles({ orgYaml: out }).org.branding.faviconUrl).toBe('asset:favicon');
  });

  it('removes an image and theme entries the form dropped, and the theme when empty', () => {
    const out = edit(ACME, { logoUrl: undefined, theme: { light: { primary: '#0B5FFF' }, dark: { primary: '#fff' } } });
    const branding = parseOrgConfigFiles({ orgYaml: out }).org.branding;
    expect(branding.logoUrl).toBeUndefined();
    expect(branding.theme).toEqual({ light: { primary: '#0B5FFF' }, dark: { primary: '#fff' } });
    expect(out).toContain('primary: "#0B5FFF" # brand blue');

    const noTheme = edit(ACME, { theme: { light: {}, dark: {} } });
    expect(noTheme).not.toContain('theme:');
    expect(noTheme).toContain('chartPalette: [red, blue]');
  });

  it('adds a branding section to a config without one', () => {
    const orgYaml = 'org:\n  id: acme\n';
    const current = BrandingFormSchema.parse({ productName: 'query.new', theme: {} });
    const out = setBrandingInOrgYaml(orgYaml, { ...current, productName: 'Acme Q', logoUrl: 'asset:logo' }, current);
    expect(parseOrgConfigFiles({ orgYaml: out }).org.branding).toMatchObject({ productName: 'Acme Q', logoUrl: 'asset:logo' });
    expect(out.startsWith('org:\n  id: acme\n')).toBe(true);
  });

  it('refuses to edit a stored file that is not a YAML mapping', () => {
    const current = formOf('');
    expect(() => setBrandingInOrgYaml('- a\n- b\n', { ...current, productName: 'X' }, current)).toThrow(BrandingYamlEditError);
    expect(() => setBrandingInOrgYaml('a: [\n', { ...current, productName: 'X' }, current)).toThrow(BrandingYamlEditError);
    expect(() => setBrandingInOrgYaml('branding: 3\n', { ...current, productName: 'X' }, current)).toThrow(BrandingYamlEditError);
  });
});

describe('BrandingFormSchema', () => {
  it('validates like the org config schema', () => {
    const ok = { productName: 'Acme', theme: { light: { primary: '#000' } } };
    expect(BrandingFormSchema.parse(ok).theme).toEqual({ light: { primary: '#000' }, dark: {} });
    expect(BrandingFormSchema.safeParse({ ...ok, productName: '' }).success).toBe(false);
    expect(BrandingFormSchema.safeParse({ ...ok, logoUrl: 'http://acme.com/l.png' }).success).toBe(false);
    expect(BrandingFormSchema.safeParse({ ...ok, logoUrl: 'asset:favicon' }).success).toBe(false);
    expect(BrandingFormSchema.safeParse({ ...ok, theme: { light: { primary: 'url(https://x)' } } }).success).toBe(false);
    expect(BrandingFormSchema.safeParse({ ...ok, theme: { light: { primary: 'red; } body {' } } }).success).toBe(false);
    expect(BrandingFormSchema.safeParse({ ...ok, fontFamily: 'serif' }).success).toBe(false);
  });
});
