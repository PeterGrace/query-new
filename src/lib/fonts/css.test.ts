import { describe, expect, it } from 'vitest';
import {
  buildFontCss,
  cssFamilyName,
  familiesOf,
  fontFaceRule,
  parseStoredSelection,
  reconcileSelection,
} from './css';
import { normalizeFontFamily, normalizeFontWeight, type CustomFontSummary } from './types';

function face(overrides: Partial<CustomFontSummary>): CustomFontSummary {
  return {
    id: 'f1',
    family: 'Faustina',
    style: 'normal',
    weight: '100 900',
    file_name: 'Faustina-VariableFont_wght.ttf',
    media_type: 'font/ttf',
    byte_size: 120080,
    uploaded_by: { id: 'u1', email: 'test@example.com' },
    created_at: '2026-09-22T00:00:00.000Z',
    can_manage: true,
    ...overrides,
  };
}

describe('fontFaceRule', () => {
  it('emits a complete @font-face with the right format hint', () => {
    const css = fontFaceRule(face({ id: 'abc', style: 'italic', media_type: 'font/woff2' }));
    expect(css).toContain('font-family: "Faustina";');
    expect(css).toContain('src: url("/api/fonts/abc/file") format("woff2");');
    expect(css).toContain('font-weight: 100 900;');
    expect(css).toContain('font-style: italic;');
    expect(css).toContain('font-display: swap;');
  });

  it('strips quote characters from a family so the rule cannot break out', () => {
    expect(cssFamilyName('Bad"Name\\')).toBe('"BadName"');
  });
});

describe('buildFontCss', () => {
  const fonts = [
    face({ id: 'a' }),
    face({ id: 'b', style: 'italic' }),
    face({ id: 'c', family: 'Lora', weight: '400' }),
  ];

  it('declares every face but only sets variables for chosen slots', () => {
    const css = buildFontCss(fonts, { body: null, heading: null });
    expect(css.match(/@font-face/g)).toHaveLength(3);
    expect(css).not.toContain('--font-app-sans');
    expect(css).not.toContain('--font-app-heading');
    expect(css).not.toContain('h1, h2');
  });

  it('sets the body variable and the heading rule when selected', () => {
    const css = buildFontCss(fonts, { body: 'Faustina', heading: 'Lora' });
    expect(css).toContain('--font-app-sans: "Faustina";');
    expect(css).toContain('--font-app-heading: "Lora";');
    expect(css).toContain('h1, h2, h3, h4, h5, h6 {\n  font-family: var(--font-app-heading);');
  });

  it('is empty when nothing is uploaded and nothing is chosen', () => {
    expect(buildFontCss([], { body: null, heading: null })).toBe('');
  });
});

describe('selection helpers', () => {
  it('lists families once, in first-seen order', () => {
    expect(
      familiesOf([face({ family: 'B' }), face({ family: 'A' }), face({ family: 'B' })]),
    ).toEqual(['B', 'A']);
  });

  it('drops selections whose family was deleted', () => {
    const fonts = [face({ family: 'Faustina' })];
    expect(reconcileSelection({ body: 'Faustina', heading: 'Gone' }, fonts)).toEqual({
      body: 'Faustina',
      heading: null,
    });
  });

  it('parses stored JSON defensively', () => {
    expect(parseStoredSelection(null)).toEqual({ body: null, heading: null });
    expect(parseStoredSelection('not json')).toEqual({ body: null, heading: null });
    expect(parseStoredSelection('{"body":"Faustina","heading":42}')).toEqual({
      body: 'Faustina',
      heading: null,
    });
  });
});

describe('validation', () => {
  it('accepts single weights and ascending ranges', () => {
    expect(normalizeFontWeight('400')).toEqual({ weight: '400' });
    expect(normalizeFontWeight(' 100   900 ')).toEqual({ weight: '100 900' });
    expect(normalizeFontWeight('900 100')).toHaveProperty('error');
    expect(normalizeFontWeight('bold')).toHaveProperty('error');
    expect(normalizeFontWeight(400)).toHaveProperty('error');
  });

  it('rejects family names that could escape a CSS string', () => {
    expect(normalizeFontFamily('  Playfair   Display ')).toEqual({ family: 'Playfair Display' });
    expect(normalizeFontFamily('')).toHaveProperty('error');
    expect(normalizeFontFamily('Evil"; } body { display:none')).toHaveProperty('error');
    expect(normalizeFontFamily('x'.repeat(81))).toHaveProperty('error');
  });
});
