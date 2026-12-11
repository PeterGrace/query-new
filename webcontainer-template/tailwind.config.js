/**
 * Tokens mirror query.new's theme; values live in src/qn/theme.css (--qn-*,
 * full colours so the org's theme can override them with any CSS colour).
 * color-mix with transparent keeps opacity modifiers working: bg-primary/10.
 */
const token = (name) => 'color-mix(in oklch, var(--qn-' + name + ') calc(<alpha-value> * 100%), transparent)';

/** @type {import('tailwindcss').Config} */
export default {
  darkMode: 'class',
  // `vibe:` variant mirrors query.new's third theme.
  plugins: [({ addVariant }) => addVariant('vibe', '.vibe &')],
  content: ['./index.html', './src/**/*.{ts,tsx,js,jsx}'],
  theme: {
    extend: {
      colors: {
        border: token('border'),
        input: token('input'),
        ring: token('ring'),
        background: token('background'),
        foreground: token('foreground'),
        primary: { DEFAULT: token('primary'), foreground: token('primary-foreground') },
        secondary: { DEFAULT: token('secondary'), foreground: token('secondary-foreground') },
        muted: { DEFAULT: token('muted'), foreground: token('muted-foreground') },
        accent: { DEFAULT: token('accent'), foreground: token('accent-foreground') },
        card: { DEFAULT: token('card'), foreground: token('card-foreground') },
        brand: { DEFAULT: token('brand'), foreground: token('brand-foreground') },
        success: token('success'),
        warning: token('warning'),
        danger: token('danger'),
        chart: {
          1: token('chart-1'),
          2: token('chart-2'),
          3: token('chart-3'),
          4: token('chart-4'),
          5: token('chart-5'),
          6: token('chart-6'),
        },
      },
      // query.new: --radius 0.5rem; cards use xl (radius + 4px).
      borderRadius: { xl: '0.75rem', lg: '0.5rem', md: 'calc(0.5rem - 2px)', sm: 'calc(0.5rem - 4px)' },
      fontFamily: {
        // Geist, same as query.new (bundled via @fontsource — no network fonts).
        sans: ['"Geist Variable"', 'ui-sans-serif', 'system-ui', 'sans-serif'],
        mono: ['"Geist Mono Variable"', 'ui-monospace', 'SFMono-Regular', 'monospace'],
      },
      keyframes: {
        'fade-in': { from: { opacity: '0', transform: 'translateY(4px)' }, to: { opacity: '1', transform: 'none' } },
        shimmer: { '100%': { transform: 'translateX(100%)' } },
      },
      animation: {
        'fade-in': 'fade-in 0.35s ease-out both',
        shimmer: 'shimmer 1.6s infinite',
      },
    },
  },
};
