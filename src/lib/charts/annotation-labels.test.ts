import { describe, expect, it } from 'vitest';
import { estimateTextWidth, fitLabel, LABEL_ROW, layoutXLabels, layoutYLabels, type XLabelInput } from './annotation-labels';

const width = (t: string) => [...t].length * 6;
const plot = { left: 0, right: 600 };
const event = (key: string, x: number, label = key): XLabelInput => ({ key, x, label, kind: 'beside' });
const rowsOf = (items: XLabelInput[], maxRows = 3) =>
  Object.fromEntries(layoutXLabels(items, plot, { maxRows, width }).labels.map((l) => [l.key, l.row]));

describe('layoutXLabels', () => {
  it('keeps far-apart labels on one row', () => {
    expect(rowsOf([event('v5.1', 50), event('v5.2', 300)])).toEqual({ 'v5.1': 0, 'v5.2': 0 });
  });

  it('moves a label that would overlap the previous one to the next row, and reuses rows', () => {
    expect(rowsOf([event('Pricing change', 100), event('v5.2 release', 130), event('Outage', 400)])).toEqual({
      'Pricing change': 0,
      'v5.2 release': 1,
      Outage: 0,
    });
  });

  it('flips an event label to the left of its line near the right edge', () => {
    const [l] = layoutXLabels([event('Year end', 580)], plot, { maxRows: 3, width }).labels;
    expect(l).toMatchObject({ anchor: 'end', x: 576, text: 'Year end' });
  });

  it('centres band and highlight labels on their x, kept inside the plot', () => {
    const { labels } = layoutXLabels(
      [{ key: 'band', x: 300, label: 'Promo', kind: 'center' }, { key: 'peak', x: 595, label: 'Peak', kind: 'center' }],
      plot,
      { maxRows: 3, width },
    );
    expect(labels.find((l) => l.key === 'band')).toMatchObject({ anchor: 'middle', x: 300 });
    expect(labels.find((l) => l.key === 'peak')).toMatchObject({ anchor: 'middle', x: 600 - 12 });
  });

  it('puts labels of different kinds on separate rows when they overlap', () => {
    // An event and the band it opens: the reviewer's "Promo start" + "Promo period".
    expect(
      rowsOf([event('Promo start', 100), { key: 'Promo period', x: 140, label: 'Promo period', kind: 'center' }]),
    ).toEqual({ 'Promo start': 0, 'Promo period': 1 });
  });

  it('turns labels past the row limit into numbered markers listed in notes', () => {
    const layout = layoutXLabels([event('a-first', 100), event('b-second', 110), event('c-third', 120)], plot, {
      maxRows: 2,
      width,
    });
    expect(layout.notes).toEqual([{ marker: 1, key: 'c-third', label: 'c-third' }]);
    expect(layout.labels.find((l) => l.key === 'c-third')).toMatchObject({ text: '1', marker: 1 });
    expect(layout.labels.filter((l) => l.marker === undefined).every((l) => l.row < 2)).toBe(true);
  });

  it('puts a marker in a row with room, else in one marker row, pushed apart', () => {
    // Two rows full around x=100–130; c and d overflow. A marker for c fits
    // nowhere near x=120, so both share a third row without overlapping.
    const layout = layoutXLabels(
      [event('a-first', 100), event('b-second', 110), event('c', 120, 'c-third'), event('d', 122, 'd-fourth')],
      plot,
      { maxRows: 2, width },
    );
    expect(layout.rows).toBe(3);
    const [m1, m2] = layout.labels.filter((l) => l.marker !== undefined);
    expect([m1.row, m2.row]).toEqual([2, 2]);
    expect(m2.x - m2.width / 2).toBeGreaterThanOrEqual(m1.x + m1.width / 2);

    // A wide label that clears no row can still leave room for its narrow
    // marker in row 0: then no extra row.
    const roomy = layoutXLabels(
      [event('a', 100, 'aaaaaaaaaa'), event('b', 110, 'bbbbbbbbbb'), { key: 'c', x: 200, label: 'cccccccccc', kind: 'center' }],
      plot,
      { maxRows: 2, width },
    );
    expect(roomy.rows).toBe(2);
    expect(roomy.labels.find((l) => l.key === 'c')).toMatchObject({ row: 0, marker: 1, text: '1' });
  });

  it('needs no rows without labels', () => {
    expect(layoutXLabels([{ key: 'x', x: 10, label: '', kind: 'beside' }], plot, { maxRows: 3, width }).rows).toBe(0);
  });
});

describe('fitLabel', () => {
  it('cuts with an ellipsis to fit', () => {
    const text = fitLabel('A very long event label', 60, width);
    expect(text.endsWith('…')).toBe(true);
    expect(width(text)).toBeLessThanOrEqual(60);
  });

  it('never splits an emoji', () => {
    for (let room = 6; room < 80; room += 6) {
      const text = fitLabel('Promo 🚀 sale', room, width);
      expect(text).not.toMatch(/[\uD800-\uDBFF](?![\uDC00-\uDFFF])/);
    }
  });

  it('counts an emoji as one character in the estimate', () => {
    expect(estimateTextWidth('🚀')).toBe(estimateTextWidth('a'));
  });
});

describe('layoutYLabels', () => {
  const box = { left: 0, right: 600, top: 0, bottom: 200 };

  it('pushes close reference-line labels apart', () => {
    const placed = layoutYLabels([{ key: 'goal', y: 80, label: 'Q3 goal' }, { key: 'ly', y: 84, label: 'Last year' }], box, width);
    const [a, b] = placed;
    expect(b.y - a.y).toBeGreaterThanOrEqual(LABEL_ROW);
  });

  it('keeps labels inside the plot, pushing up from the bottom', () => {
    const placed = layoutYLabels(
      [{ key: 'a', y: 195, label: 'a' }, { key: 'b', y: 196, label: 'b' }, { key: 'c', y: 199, label: 'c' }],
      box,
      width,
    );
    expect(Math.max(...placed.map((p) => p.y))).toBeLessThanOrEqual(197);
    const ys = placed.map((p) => p.y).sort((x, y) => x - y);
    expect(ys[1] - ys[0]).toBeGreaterThanOrEqual(LABEL_ROW);
    expect(ys[2] - ys[1]).toBeGreaterThanOrEqual(LABEL_ROW);
  });

  it('leaves a lone label where it asked to be, right-anchored', () => {
    expect(layoutYLabels([{ key: 't', y: 50, label: 'target' }], box, width)).toEqual([
      { key: 't', y: 50, x: 596, text: 'target', width: 36 },
    ]);
  });
});
