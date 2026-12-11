// Chart styling configuration.
//
// Categorical palette — muted, earth-leaning hues. Slot ORDER is the
// colour-blind-safety mechanism, not decoration: the order below was chosen by
// running candidate orderings through a palette validator and keeping only ones
// that clear every gate. Re-run the validator before reordering or adding a slot.
//
// The previous palette opened indigo (#6366f1) then violet (#8b5cf6) — adjacent
// hues at near-identical lightness, so every two-series chart got a pair that was
// hard to tell apart. Slots 1 and 2 are now warm/cool and light/dark, which is
// where almost all of the readability comes from.
//
// Both modes validated on their real surfaces (light #ffffff, dark #090909):
// lightness band, chroma floor, adjacent-pair CVD separation, normal-vision
// separation, and >= 3:1 contrast all pass. Worst adjacent CVD dE 12.2, worst
// adjacent normal-vision dE 16.8.
//
// Ordering constraints worth knowing before touching this: green must not sit
// beside ochre (protan collision) or terracotta (deutan collision), and teal must
// not sit beside plum (protan collision).

export const CHART_COLORS_LIGHT = [
  '#c38323', // 1 ochre
  '#195f91', // 2 deep blue
  '#2b8553', // 3 pine green
  '#9575b9', // 4 muted plum
  '#c1514d', // 5 terracotta
  '#00819b', // 6 teal
];

// Same six hues re-stepped for the dark surface, not an automatic flip: only the
// blue needed moving — at its light step it fell below both the dark lightness
// band and 3:1 contrast on #090909.
export const CHART_COLORS_DARK = [
  '#c38323', // 1 ochre
  '#3b89c6', // 2 blue (lifted for the dark surface)
  '#2b8553', // 3 pine green
  '#9575b9', // 4 muted plum
  '#c1514d', // 5 terracotta
  '#00819b', // 6 teal
];

/** Default palette. Server-side callers and stored widget configs use the light steps. */
export const CHART_COLORS = CHART_COLORS_LIGHT;

/**
 * Recessive chrome — gridlines, axes and tick ink sit behind the data, so these
 * are near-surface neutrals rather than anything with hue. Dark steps are listed
 * explicitly because the light values invert badly (a near-white gridline on a
 * near-black surface reads louder than the data).
 */
export interface ChartChrome {
  grid: string;
  axis: string;
  tick: string;
  surface: string;
  linkNeutral: string;
}

export const CHART_CHROME: { light: ChartChrome; dark: ChartChrome } = {
  light: {
    grid: '#eceae5',
    axis: '#d6d3cc',
    tick: '#78716c',
    surface: '#ffffff',
    linkNeutral: '#78716c',
  },
  dark: {
    grid: '#242423',
    axis: '#383835',
    tick: '#9a938c',
    surface: '#090909',
    linkNeutral: '#9a938c',
  },
};
