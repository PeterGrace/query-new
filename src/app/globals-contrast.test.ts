import { readFileSync } from 'node:fs';
import { join } from 'node:path';
import { describe, expect, it } from 'vitest';

/** Contrast of the field tokens in globals.css, computed from their oklch values. */

const css = readFileSync(join(process.cwd(), 'src/app/globals.css'), 'utf8').replace(/\/\*[\s\S]*?\*\//g, '');

function themeTokens(selector: string): Record<string, string> {
  const block = css.match(new RegExp(`^${selector.replace('.', '\\.')}\\b[^{]*\\{([^}]*)\\}`, 'm'))?.[1];
  if (!block) throw new Error(`no ${selector} block in globals.css`);
  return Object.fromEntries([...block.matchAll(/(--[\w-]+):\s*([^;]+);/g)].map((m) => [m[1], m[2].trim()]));
}

// oklch → linear sRGB (Björn Ottosson's matrices) → WCAG relative luminance.
function luminance(oklch: string): number {
  const m = oklch.match(/^oklch\(([\d.]+) ([\d.]+) ([\d.]+)\)$/);
  if (!m) throw new Error(`not an opaque oklch(): ${oklch}`);
  const [L, C, H] = m.slice(1).map(Number);
  const a = C * Math.cos((H * Math.PI) / 180);
  const b = C * Math.sin((H * Math.PI) / 180);
  const l = (L + 0.3963377774 * a + 0.2158037573 * b) ** 3;
  const mm = (L - 0.1055613458 * a - 0.0638541728 * b) ** 3;
  const s = (L - 0.0894841775 * a - 1.291485548 * b) ** 3;
  const clamp = (v: number) => Math.min(1, Math.max(0, v));
  const r = clamp(4.0767416621 * l - 3.3077115913 * mm + 0.2309699292 * s);
  const g = clamp(-1.2684380046 * l + 2.6097574011 * mm - 0.3413193965 * s);
  const bl = clamp(-0.0041960863 * l - 0.7034186147 * mm + 1.707614701 * s);
  return 0.2126 * r + 0.7152 * g + 0.0722 * bl;
}

function contrast(x: string, y: string): number {
  const [hi, lo] = [luminance(x), luminance(y)].sort((p, q) => q - p);
  return (hi + 0.05) / (lo + 0.05);
}

const THEMES = { light: ':root', dark: '.dark', vibe: '.vibe' };
const SURFACES = ['--background', '--card', '--sidebar'];

describe('globals.css field tokens', () => {
  it('sanity: black on white is 21:1', () => {
    expect(contrast('oklch(0 0 0)', 'oklch(1 0 0)')).toBeCloseTo(21, 1);
  });

  for (const [theme, selector] of Object.entries(THEMES)) {
    const t = themeTokens(selector);
    for (const surface of SURFACES) {
      it(`${theme}: --placeholder is at least 4.5:1 on ${surface}`, () => {
        expect(contrast(t['--placeholder'], t[surface])).toBeGreaterThanOrEqual(4.5);
      });
    }
    // The composer's focus outline (Composer.tsx) sits on the card's border.
    for (const surface of ['--background', '--card']) {
      it(`${theme}: the composer focus outline is at least 3:1 on ${surface}`, () => {
        expect(contrast(t['--muted-foreground'], t[surface])).toBeGreaterThanOrEqual(3);
      });
    }
  }
});
