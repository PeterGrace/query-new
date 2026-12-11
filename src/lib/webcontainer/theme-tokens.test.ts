import { describe, expect, it } from 'vitest';
import { applyThemeTokens, THEME_TOKENS } from '../../../webcontainer-template/src/qn/theme-tokens';
import { TEMPLATE_FILES } from './template.generated';

/** An element style that records its custom properties. */
function fakeStyle() {
  const props = new Map<string, string>();
  return {
    props,
    setProperty: (name: string, value: string | null) => void props.set(name, value ?? ''),
    removeProperty: (name: string) => {
      const was = props.get(name) ?? '';
      props.delete(name);
      return was;
    },
  };
}

const TOKENS = { light: { primary: '#0B5FFF', destructive: '#D00000', sidebar: '#EEEEEE' }, dark: { primary: '#7AA7FF' } };

describe('applyThemeTokens (app side of the theme tokens)', () => {
  it('sets nothing when the org sets nothing, so theme.css applies as before', () => {
    const style = fakeStyle();
    for (const theme of ['light', 'dark', 'vibe'] as const) applyThemeTokens(style, { theme, tokens: { light: {}, dark: {} } });
    expect(style.props.size).toBe(0);
  });

  it("sets the current theme's overrides the kit has tokens for, destructive as danger", () => {
    const style = fakeStyle();
    applyThemeTokens(style, { theme: 'light', tokens: TOKENS });
    expect(Object.fromEntries(style.props)).toEqual({ '--qn-primary': '#0B5FFF', '--qn-danger': '#D00000' });
  });

  it("swaps to the dark overrides and clears the light ones; vibe gets none, as in the host", () => {
    const style = fakeStyle();
    applyThemeTokens(style, { theme: 'light', tokens: TOKENS });
    applyThemeTokens(style, { theme: 'dark', tokens: TOKENS });
    expect(Object.fromEntries(style.props)).toEqual({ '--qn-primary': '#7AA7FF' });
    applyThemeTokens(style, { theme: 'vibe', tokens: TOKENS });
    expect(style.props.size).toBe(0);
  });
});

describe('template theme', () => {
  const css = TEMPLATE_FILES['src/qn/theme.css'];

  it('defines every overridable token as a full colour defaulting to its channel token', () => {
    for (const token of THEME_TOKENS) {
      expect(css).toContain(`--qn-${token}: oklch(var(--${token}));`);
      // The channel token keeps its value in each theme, so default apps look as before.
      expect(css.match(new RegExp(`^  --${token}: [0-9. ]+;$`, 'gm'))).toHaveLength(3);
    }
  });

  it('keeps brand an alias of primary', () => {
    expect(css).toContain('--qn-brand: var(--qn-primary);');
    expect(css).toContain('--qn-brand-foreground: var(--qn-primary-foreground);');
  });

  it('paints Tailwind colours and the chart kit only through the overridable tokens', () => {
    const tailwind = TEMPLATE_FILES['tailwind.config.js'];
    const used = [...tailwind.matchAll(/token\('([a-z0-9-]+)'\)/g)].map((m) => m[1]);
    expect(used.length).toBeGreaterThan(20);
    for (const token of used) expect([...THEME_TOKENS, 'brand', 'brand-foreground']).toContain(token);
    expect(tailwind).toContain("'color-mix(in oklch, var(--qn-' + name + ') calc(<alpha-value> * 100%), transparent)'");
    for (const file of Object.keys(TEMPLATE_FILES).filter((f) => f.startsWith('src/qn/') && /\.tsx?$/.test(f))) {
      expect(TEMPLATE_FILES[file], file).not.toMatch(/oklch\(var\(/);
    }
  });
});
