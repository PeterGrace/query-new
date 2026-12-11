/**
 * Label colors are a fixed palette of tokens, not free-form hex.
 *
 * Storing a token means every chip is legible in both themes (each token ships a
 * light and a dark treatment below) and the palette stays coherent as labels
 * accumulate. Arbitrary hex would let users pick unreadable combinations and
 * would need per-chip contrast math.
 */
export const LABEL_COLORS = [
  'slate',
  'red',
  'orange',
  'amber',
  'green',
  'teal',
  'blue',
  'indigo',
  'purple',
  'pink',
] as const;

export type LabelColor = (typeof LABEL_COLORS)[number];

export const DEFAULT_LABEL_COLOR: LabelColor = 'slate';

export function isLabelColor(value: unknown): value is LabelColor {
  return typeof value === 'string' && (LABEL_COLORS as readonly string[]).includes(value);
}

/** Falls back to the default for anything unrecognised (e.g. an older row). */
export function toLabelColor(value: unknown): LabelColor {
  return isLabelColor(value) ? value : DEFAULT_LABEL_COLOR;
}

/**
 * Deterministic color for a new label, derived from its name — so labels get a
 * useful spread of colors without anyone having to choose one, and the same name
 * always lands on the same color. Owners can override it afterwards.
 */
export function colorForName(name: string): LabelColor {
  let hash = 0;
  for (let i = 0; i < name.length; i++) {
    hash = (hash * 31 + name.toLowerCase().charCodeAt(i)) >>> 0;
  }
  // Skip index 0 (slate) so auto-assigned colors are never the neutral default.
  return LABEL_COLORS[1 + (hash % (LABEL_COLORS.length - 1))];
}

/**
 * Full Tailwind class strings per token. These must stay literal — Tailwind v4
 * scans source text, so an interpolated `bg-${color}-100` would never be built.
 */
export const LABEL_COLOR_CLASSES: Record<
  LabelColor,
  { chip: string; active: string; swatch: string }
> = {
  slate: {
    chip: 'bg-slate-100 text-slate-700 border-slate-200 dark:bg-slate-400/15 dark:text-slate-300 dark:border-slate-400/30',
    active: 'bg-slate-600 text-white border-slate-600 dark:bg-slate-400 dark:text-slate-950 dark:border-slate-400',
    swatch: 'bg-slate-500',
  },
  red: {
    chip: 'bg-red-100 text-red-700 border-red-200 dark:bg-red-500/15 dark:text-red-300 dark:border-red-500/30',
    active: 'bg-red-600 text-white border-red-600 dark:bg-red-500 dark:text-white dark:border-red-500',
    swatch: 'bg-red-500',
  },
  orange: {
    chip: 'bg-orange-100 text-orange-700 border-orange-200 dark:bg-orange-500/15 dark:text-orange-300 dark:border-orange-500/30',
    active: 'bg-orange-600 text-white border-orange-600 dark:bg-orange-500 dark:text-white dark:border-orange-500',
    swatch: 'bg-orange-500',
  },
  amber: {
    chip: 'bg-amber-100 text-amber-800 border-amber-200 dark:bg-amber-500/15 dark:text-amber-300 dark:border-amber-500/30',
    active: 'bg-amber-600 text-white border-amber-600 dark:bg-amber-500 dark:text-amber-950 dark:border-amber-500',
    swatch: 'bg-amber-500',
  },
  green: {
    chip: 'bg-green-100 text-green-700 border-green-200 dark:bg-green-500/15 dark:text-green-300 dark:border-green-500/30',
    active: 'bg-green-600 text-white border-green-600 dark:bg-green-500 dark:text-white dark:border-green-500',
    swatch: 'bg-green-500',
  },
  teal: {
    chip: 'bg-teal-100 text-teal-700 border-teal-200 dark:bg-teal-500/15 dark:text-teal-300 dark:border-teal-500/30',
    active: 'bg-teal-600 text-white border-teal-600 dark:bg-teal-500 dark:text-white dark:border-teal-500',
    swatch: 'bg-teal-500',
  },
  blue: {
    chip: 'bg-blue-100 text-blue-700 border-blue-200 dark:bg-blue-500/15 dark:text-blue-300 dark:border-blue-500/30',
    active: 'bg-blue-600 text-white border-blue-600 dark:bg-blue-500 dark:text-white dark:border-blue-500',
    swatch: 'bg-blue-500',
  },
  indigo: {
    chip: 'bg-indigo-100 text-indigo-700 border-indigo-200 dark:bg-indigo-500/15 dark:text-indigo-300 dark:border-indigo-500/30',
    active: 'bg-indigo-600 text-white border-indigo-600 dark:bg-indigo-500 dark:text-white dark:border-indigo-500',
    swatch: 'bg-indigo-500',
  },
  purple: {
    chip: 'bg-purple-100 text-purple-700 border-purple-200 dark:bg-purple-500/15 dark:text-purple-300 dark:border-purple-500/30',
    active: 'bg-purple-600 text-white border-purple-600 dark:bg-purple-500 dark:text-white dark:border-purple-500',
    swatch: 'bg-purple-500',
  },
  pink: {
    chip: 'bg-pink-100 text-pink-700 border-pink-200 dark:bg-pink-500/15 dark:text-pink-300 dark:border-pink-500/30',
    active: 'bg-pink-600 text-white border-pink-600 dark:bg-pink-500 dark:text-white dark:border-pink-500',
    swatch: 'bg-pink-500',
  },
};

/** Human-readable name for the swatch picker's tooltip. */
export function labelColorTitle(color: LabelColor): string {
  return color.charAt(0).toUpperCase() + color.slice(1);
}
