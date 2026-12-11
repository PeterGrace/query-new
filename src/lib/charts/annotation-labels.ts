// Placement of chart annotation labels (story annotations), in one pass so
// no two labels overlap, whatever their kind.
//
// - Labels tied to an x value (events, x-bands, highlights) go in rows in a
//   strip above the plot. Each takes the first row where it clears the labels
//   already placed; past the row limit it becomes a numbered marker, and the
//   chart lists the full text under it.
// - Labels tied to a y value (reference lines, y-bands) sit at the plot's
//   right edge and are pushed apart vertically.
//
// Pure: positions are pixels, and text width comes from the caller.

export type TextWidth = (text: string) => number;

/** How an x-tied label sits against its x: beside a line (events) or centred on it (bands, highlights). */
export type XLabelKind = 'beside' | 'center';

export interface XLabelInput {
  key: string;
  /** Pixel x of the line, band centre or point. */
  x: number;
  label: string;
  kind: XLabelKind;
}

export interface PlacedXLabel {
  key: string;
  /** Pixel x of the text anchor. */
  x: number;
  anchor: 'start' | 'middle' | 'end';
  /** Row of the strip, 0 nearest the plot. */
  row: number;
  /** The label, cut to fit when needed, or the marker number. */
  text: string;
  /** Width of `text` (from the caller's TextWidth). */
  width: number;
  /** Set when the label did not fit in the rows: its number in the note under the chart. */
  marker?: number;
}

export interface XLabelLayout {
  labels: PlacedXLabel[];
  /** Rows the strip needs (0 when there are no labels): at most `maxRows`, plus one for markers that fit in none. */
  rows: number;
  /** Labels shown as markers, in marker order. */
  notes: Array<{ marker: number; key: string; label: string }>;
}

export interface YLabelInput {
  key: string;
  /** Pixel y the label's baseline would like to sit at. */
  y: number;
  label: string;
}

export interface PlacedYLabel {
  key: string;
  /** Baseline y, after pushing apart. */
  y: number;
  /** Right-anchored x of the text. */
  x: number;
  text: string;
  width: number;
}

/** Gap between a line and its label, and between labels on one row. */
const PAD = 4;
const GAP = 8;
/** Gap between markers pushed apart in the marker row. */
const MARKER_GAP = 3;

/** Rough width of 11px UI text, for where nothing can measure it (server render, tests). */
export const estimateTextWidth = (text: string, fontSize = 11) => [...text].length * fontSize * 0.58;

let measureContext: CanvasRenderingContext2D | null | undefined;

/**
 * Width of `text` in the page's font at `fontSize`, measured on a canvas;
 * falls back to the estimate without one.
 */
export function measureTextWidth(text: string, fontSize = 11): number {
  if (measureContext === undefined) {
    measureContext = typeof document === 'undefined' ? null : document.createElement('canvas').getContext('2d');
  }
  if (!measureContext) return estimateTextWidth(text, fontSize);
  measureContext.font = `${fontSize}px ${getComputedStyle(document.body).fontFamily}`;
  return measureContext.measureText(text).width;
}

/** `label`, cut by code point (never inside an emoji) with an ellipsis until it fits `room`. */
export function fitLabel(label: string, room: number, width: TextWidth): string {
  if (width(label) <= room) return label;
  const chars = [...label];
  while (chars.length > 1 && width(`${chars.join('')}…`) > room) chars.pop();
  return `${chars.join('').trimEnd()}…`;
}

type Span = [number, number];

const clear = (span: Span, placed: Span[]) => placed.every(([a, b]) => span[1] + GAP <= a || span[0] >= b + GAP);

function besideSpan(x: number, w: number, anchor: 'start' | 'end'): Span {
  return anchor === 'start' ? [x + PAD, x + PAD + w] : [x - PAD - w, x - PAD];
}

/** Centre `w` on `x`, kept inside the plot; returns the span and its centre. */
function centredSpan(x: number, w: number, plot: { left: number; right: number }): { span: Span; centre: number } {
  const left = Math.min(Math.max(x - w / 2, plot.left), Math.max(plot.right - w, plot.left));
  return { span: [left, left + w], centre: left + w / 2 };
}

export function layoutXLabels(
  items: readonly XLabelInput[],
  plot: { left: number; right: number },
  options: { maxRows: number; width?: TextWidth },
): XLabelLayout {
  const width = options.width ?? estimateTextWidth;
  const maxRows = Math.max(1, options.maxRows);
  const rows: Span[][] = [];
  const labels: PlacedXLabel[] = [];
  const overflow: XLabelInput[] = [];

  const sorted = items.filter((i) => i.label && Number.isFinite(i.x)).sort((a, b) => a.x - b.x);
  for (const item of sorted) {
    let placed: Omit<PlacedXLabel, 'row'>;
    let span: Span;
    if (item.kind === 'beside') {
      const roomRight = plot.right - (item.x + PAD);
      const roomLeft = item.x - PAD - plot.left;
      const anchor = width(item.label) <= roomRight || roomRight >= roomLeft ? 'start' : 'end';
      const text = fitLabel(item.label, Math.max(anchor === 'start' ? roomRight : roomLeft, 0), width);
      const w = width(text);
      span = besideSpan(item.x, w, anchor);
      placed = { key: item.key, x: anchor === 'start' ? item.x + PAD : item.x - PAD, anchor, text, width: w };
    } else {
      const text = fitLabel(item.label, plot.right - plot.left, width);
      const w = width(text);
      const c = centredSpan(item.x, w, plot);
      span = c.span;
      placed = { key: item.key, x: c.centre, anchor: 'middle', text, width: w };
    }
    const row = rows.findIndex((r) => clear(span, r));
    if (row !== -1 || rows.length < maxRows) {
      const at = row !== -1 ? row : rows.push([]) - 1;
      rows[at].push(span);
      labels.push({ ...placed, row: at });
    } else {
      overflow.push(item);
    }
  }

  // Markers: a number in place of the label, in the first row with room.
  // Those that find none share one more row, pushed apart left to right.
  const notes = overflow.map((item, i) => ({ marker: i + 1, key: item.key, label: item.label }));
  let markerRow = -1;
  let markerRight = -Infinity;
  overflow.forEach((item, i) => {
    const text = String(i + 1);
    const w = width(text) + 6;
    const { span, centre } = centredSpan(item.x, w, plot);
    let row = rows.findIndex((r) => clear(span, r));
    let x = centre;
    if (row === -1) {
      if (markerRow === -1) markerRow = rows.push([]) - 1;
      row = markerRow;
      const left = Math.max(span[0], markerRight + MARKER_GAP);
      x = left + w / 2;
    }
    const placed: Span = [x - w / 2, x + w / 2];
    if (row === markerRow) markerRight = placed[1];
    rows[row].push(placed);
    labels.push({ key: item.key, x, anchor: 'middle', row, text, width: w, marker: i + 1 });
  });

  return { labels, rows: rows.length, notes };
}

/** Line height of a label row, in pixels. */
export const LABEL_ROW = 14;

export function layoutYLabels(
  items: readonly YLabelInput[],
  plot: { left: number; right: number; top: number; bottom: number },
  width: TextWidth = estimateTextWidth,
): PlacedYLabel[] {
  // Baselines live in [top + 10, bottom - 3]: the text's cap height above the
  // baseline stays inside the plot.
  const min = plot.top + 10;
  const max = plot.bottom - 3;
  const sorted = items
    .filter((i) => i.label && Number.isFinite(i.y))
    .map((i) => ({ ...i, at: Math.min(Math.max(i.y, min), max) }))
    .sort((a, b) => a.at - b.at);
  // Push down past the label above, then back up from the bottom edge.
  for (let i = 1; i < sorted.length; i++) sorted[i].at = Math.max(sorted[i].at, sorted[i - 1].at + LABEL_ROW);
  for (let i = sorted.length - 1; i >= 0; i--) {
    const below = i === sorted.length - 1 ? max : sorted[i + 1].at - LABEL_ROW;
    sorted[i].at = Math.max(Math.min(sorted[i].at, below), min);
  }
  const x = plot.right - PAD;
  return sorted.map((i) => {
    const text = fitLabel(i.label, (plot.right - plot.left) / 2, width);
    return { key: i.key, y: i.at, x, text, width: width(text) };
  });
}
