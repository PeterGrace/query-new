import { describe, expect, it } from 'vitest';
import { DEFAULT_BRANDING } from '@/lib/org-config/branding';
import { appThemeTokens, parseAppMessage } from './bridge-protocol';

describe('parseAppMessage', () => {
  it('parses valid messages', () => {
    expect(parseAppMessage({ qn: 1, kind: 'hello' })).toEqual({ qn: 1, kind: 'hello' });
    expect(parseAppMessage({ qn: 1, kind: 'query', id: 'abc123', name: 'kpis', params: { days: 7 } })).toEqual({
      qn: 1,
      kind: 'query',
      id: 'abc123',
      name: 'kpis',
      params: { days: 7 },
    });
  });

  it.each([
    [null],
    ['hello'],
    [{ kind: 'hello' }],
    [{ qn: 2, kind: 'hello' }],
    [{ qn: 1, kind: 'navigate', url: 'https://evil' }],
    [{ qn: 1, kind: 'query', id: '../x', name: 'kpis' }],
    [{ qn: 1, kind: 'ask', id: 'a1', question: '   ' }],
  ])('rejects %j', (m) => {
    expect(parseAppMessage(m)).toBeNull();
  });

  it('drops non-object params and clamps strings', () => {
    expect(parseAppMessage({ qn: 1, kind: 'query', id: 'a', name: 'q', params: [1, 2] })).toMatchObject({ params: {} });
    const toast = parseAppMessage({ qn: 1, kind: 'toast', message: 'x'.repeat(1000), tone: 'weird' });
    expect(toast).toMatchObject({ tone: 'info' });
    expect((toast as { message: string }).message).toHaveLength(300);
  });

  it('parses health reports defensively', () => {
    expect(parseAppMessage({ qn: 1, kind: 'health', ok: true })).toEqual({ qn: 1, kind: 'health', ok: true, error: '' });
    expect(parseAppMessage({ qn: 1, kind: 'health', ok: 'yes', error: 42 })).toEqual({ qn: 1, kind: 'health', ok: false, error: '' });
  });

  it('accepts only raster thumbnails', () => {
    expect(parseAppMessage({ qn: 1, kind: 'thumbnail', dataUrl: 'data:image/jpeg;base64,/9j/' })).toMatchObject({ kind: 'thumbnail' });
    expect(parseAppMessage({ qn: 1, kind: 'thumbnail', dataUrl: 'data:image/svg+xml;base64,PHN2Zz4=' })).toBeNull();
  });
});

describe('appThemeTokens', () => {
  it("sends nothing when the org's theme sets nothing, so apps keep the template's theme", () => {
    expect(appThemeTokens(DEFAULT_BRANDING.theme)).toEqual({ light: {}, dark: {} });
  });

  it("passes the org's overrides for both themes", () => {
    const theme = { light: { primary: '#0B5FFF', 'chart-1': 'oklch(0.6 0.2 260)' }, dark: { primary: 'rgb(122 167 255)' } };
    expect(appThemeTokens(theme)).toEqual(theme);
  });

  it('drops names and values the schema would reject', () => {
    const tokens = appThemeTokens({
      light: {
        primary: '#0B5FFF',
        'primary;color': 'red',
        'Primary': 'red',
        ring: 'red; } body { display: none',
        accent: 'url(https://evil.example/x.png)',
        border: 'var(',
        input: '</style><script>',
        muted: ' ',
      },
      dark: { primary: 'red /* x', background: "'red" },
    });
    expect(tokens).toEqual({ light: { primary: '#0B5FFF' }, dark: {} });
  });

  it("drops values that read the host's custom properties, which the app does not have", () => {
    const tokens = appThemeTokens({
      light: { primary: '#0B5FFF', sidebar: 'var(--sidebar-primary)', ring: 'color-mix(in oklch, VAR(--primary) 80%, black)' },
      dark: { primary: 'rgb(122 167 255)', accent: 'color-mix(in oklch, #0B5FFF 80%, black)' },
    });
    expect(tokens).toEqual({ light: { primary: '#0B5FFF' }, dark: { primary: 'rgb(122 167 255)', accent: 'color-mix(in oklch, #0B5FFF 80%, black)' } });
  });
});
