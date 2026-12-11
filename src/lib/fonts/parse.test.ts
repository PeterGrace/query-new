import { describe, expect, it } from 'vitest';
import { deflateSync } from 'node:zlib';
import { detectFontMediaType, detectFontMeta, detectFromFileName, InvalidWoffError } from './parse';
import { MAX_FONT_BYTES } from './types';

/**
 * Builds a minimal SFNT (TTF layout) with just the tables the parser reads.
 * Real fonts carry glyphs and metrics too, but the directory format is the
 * same, so this exercises the actual offset arithmetic.
 */
function buildSfnt(
  tables: Array<[string, Uint8Array]>,
  header: 'ttf' | 'otf' = 'ttf',
): Uint8Array {
  const dirSize = 12 + tables.length * 16;
  const padded = tables.map(([, data]) => Math.ceil(data.length / 4) * 4);
  const total = dirSize + padded.reduce((a, b) => a + b, 0);
  const out = new Uint8Array(total);
  const view = new DataView(out.buffer);

  if (header === 'otf') out.set([0x4f, 0x54, 0x54, 0x4f], 0); // 'OTTO'
  else view.setUint32(0, 0x00010000);
  view.setUint16(4, tables.length);

  let offset = dirSize;
  tables.forEach(([tag, data], i) => {
    const rec = 12 + i * 16;
    for (let c = 0; c < 4; c++) out[rec + c] = tag.charCodeAt(c);
    view.setUint32(rec + 8, offset);
    view.setUint32(rec + 12, data.length);
    out.set(data, offset);
    offset += padded[i];
  });
  return out;
}

function buildWoff(tables: Array<[string, Uint8Array]>, compress = true): Uint8Array {
  const directoryEnd = 44 + tables.length * 20;
  const stored = tables.map(([, data]) => {
    const compressed = deflateSync(data);
    return compress && compressed.length < data.length ? compressed : data;
  });
  const out = new Uint8Array(directoryEnd + stored.reduce((sum, data) => sum + Math.ceil(data.length / 4) * 4, 0));
  const view = new DataView(out.buffer);
  out.set([0x77, 0x4f, 0x46, 0x46]);
  view.setUint32(8, out.length);
  view.setUint16(12, tables.length);
  let offset = directoryEnd;
  tables.forEach(([tag, data], i) => {
    const rec = 44 + i * 20;
    for (let c = 0; c < 4; c++) out[rec + c] = tag.charCodeAt(c);
    view.setUint32(rec + 4, offset);
    view.setUint32(rec + 8, stored[i].length);
    view.setUint32(rec + 12, data.length);
    out.set(stored[i], offset);
    offset += Math.ceil(stored[i].length / 4) * 4;
  });
  return out;
}

function utf16(text: string): Uint8Array {
  const out = new Uint8Array(text.length * 2);
  for (let i = 0; i < text.length; i++) {
    out[i * 2] = text.charCodeAt(i) >> 8;
    out[i * 2 + 1] = text.charCodeAt(i) & 0xff;
  }
  return out;
}

/** `name` table with Windows/Unicode/en-US records. */
function nameTable(records: Array<[number, string]>): Uint8Array {
  const strings = records.map(([, text]) => utf16(text));
  const stringsLength = strings.reduce((a, s) => a + s.length, 0);
  const stringOffset = 6 + records.length * 12;
  const out = new Uint8Array(stringOffset + stringsLength);
  const view = new DataView(out.buffer);
  view.setUint16(0, 0);
  view.setUint16(2, records.length);
  view.setUint16(4, stringOffset);
  let cursor = 0;
  records.forEach(([id], i) => {
    const rec = 6 + i * 12;
    view.setUint16(rec, 3); // platform: Windows
    view.setUint16(rec + 2, 1); // encoding: Unicode BMP
    view.setUint16(rec + 4, 0x409); // en-US
    view.setUint16(rec + 6, id);
    view.setUint16(rec + 8, strings[i].length);
    view.setUint16(rec + 10, cursor);
    out.set(strings[i], stringOffset + cursor);
    cursor += strings[i].length;
  });
  return out;
}

function os2Table({ weightClass, italic }: { weightClass: number; italic: boolean }): Uint8Array {
  const out = new Uint8Array(96);
  const view = new DataView(out.buffer);
  view.setUint16(4, weightClass);
  view.setUint16(62, italic ? 0x0001 : 0x0040);
  return out;
}

function fvarTable(axes: Array<[string, number, number, number]>): Uint8Array {
  const axisSize = 20;
  const out = new Uint8Array(16 + axes.length * axisSize);
  const view = new DataView(out.buffer);
  view.setUint16(0, 1);
  view.setUint16(4, 16); // axesArrayOffset
  view.setUint16(8, axes.length);
  view.setUint16(10, axisSize);
  axes.forEach(([tag, min, def, max], i) => {
    const rec = 16 + i * axisSize;
    for (let c = 0; c < 4; c++) out[rec + c] = tag.charCodeAt(c);
    view.setInt32(rec + 4, min * 65536);
    view.setInt32(rec + 8, def * 65536);
    view.setInt32(rec + 12, max * 65536);
  });
  return out;
}

describe('detectFontMediaType', () => {
  it('recognises each container by its magic bytes', () => {
    expect(detectFontMediaType(new Uint8Array([0, 1, 0, 0, 0]))).toBe('font/ttf');
    expect(detectFontMediaType(new TextEncoder().encode('true0000'))).toBe('font/ttf');
    expect(detectFontMediaType(new TextEncoder().encode('OTTO0000'))).toBe('font/otf');
    expect(detectFontMediaType(new TextEncoder().encode('wOFF0000'))).toBe('font/woff');
    expect(detectFontMediaType(new TextEncoder().encode('wOF20000'))).toBe('font/woff2');
  });

  it('rejects anything else', () => {
    expect(detectFontMediaType(new TextEncoder().encode('<html>'))).toBeNull();
    expect(detectFontMediaType(new Uint8Array([0x89, 0x50, 0x4e, 0x47]))).toBeNull(); // PNG
    expect(detectFontMediaType(new Uint8Array([]))).toBeNull();
  });
});

describe('detectFromFileName', () => {
  it('reads Google Fonts variable downloads', () => {
    expect(detectFromFileName('Faustina-VariableFont_wght.ttf')).toEqual({
      family: 'Faustina',
      style: 'normal',
      weight: '100 900',
      source: 'filename',
    });
    expect(detectFromFileName('Faustina-Italic-VariableFont_wght.ttf')).toMatchObject({
      family: 'Faustina',
      style: 'italic',
      weight: '100 900',
    });
  });

  it('maps static style words to weights and splits camel case', () => {
    expect(detectFromFileName('PlayfairDisplay-SemiBoldItalic.woff2')).toMatchObject({
      family: 'Playfair Display',
      style: 'italic',
      weight: '600',
    });
    expect(detectFromFileName('Inter-Regular.otf')).toMatchObject({ weight: '400', style: 'normal' });
    expect(detectFromFileName('Inter-Black.otf')).toMatchObject({ weight: '900' });
    expect(detectFromFileName('Inter-ExtraLight.otf')).toMatchObject({ weight: '200' });
  });

  it('never returns an empty family', () => {
    expect(detectFromFileName('.ttf').family).toBe('Uploaded Font');
  });
});

describe('detectFontMeta', () => {
  it('prefers the typographic family and reads italic + weight range from tables', () => {
    const bytes = buildSfnt([
      ['OS/2', os2Table({ weightClass: 400, italic: true })],
      [
        'name',
        nameTable([
          [1, 'Faustina Italic'],
          [2, 'Regular'],
          [16, 'Faustina'],
          [17, 'Italic'],
        ]),
      ],
      ['fvar', fvarTable([['wght', 300, 400, 800]])],
    ]);
    expect(detectFontMeta(bytes, 'whatever.ttf')).toEqual({
      family: 'Faustina',
      style: 'italic',
      weight: '300 800',
      source: 'tables',
    });
  });

  it('falls back to name id 1 and OS/2 weight class for static fonts', () => {
    const bytes = buildSfnt(
      [
        ['OS/2', os2Table({ weightClass: 700, italic: false })],
        ['name', nameTable([[1, 'Some Serif'], [2, 'Bold']])],
      ],
      'otf',
    );
    expect(detectFontMeta(bytes, 'x.otf')).toEqual({
      family: 'Some Serif',
      style: 'normal',
      weight: '700',
      source: 'tables',
    });
  });

  it('skips repeated lower-priority name strings', () => {
    const name = nameTable([[1, 'Woffy'], [1, 'Ignored']]);
    const view = new DataView(name.buffer);
    // Repeated records may alias the first string; only the first winning rank is decoded.
    view.setUint16(18 + 10, 0);
    const bytes = buildWoff([['name', name]], false);
    expect(detectFontMeta(bytes, 'x.woff')).toMatchObject({ family: 'Woffy', source: 'tables' });
  });

  it('bounds decoding of aliased empty name strings', () => {
    const count = 5000; // stringOffset is uint16, so records must fit below 65536 bytes.
    const length = 65534;
    const stringOffset = 6 + count * 12;
    const out = new Uint8Array(stringOffset + length);
    const view = new DataView(out.buffer);
    view.setUint16(2, count);
    view.setUint16(4, stringOffset);
    for (let i = 0; i < count; i++) {
      const rec = 6 + i * 12;
      view.setUint16(rec, 3);
      view.setUint16(rec + 2, 1);
      view.setUint16(rec + 4, 0x409);
      view.setUint16(rec + 6, 1);
      view.setUint16(rec + 8, length);
    }
    const start = performance.now();
    expect(detectFontMeta(buildSfnt([['name', out]]), 'Fallback-Regular.ttf')).toMatchObject({ family: 'Fallback' });
    expect(performance.now() - start).toBeLessThan(1000);
  });

  it('reads compressed WOFF tables', () => {
    // A padded description makes the table worth compressing; real encoders
    // store a table raw when deflate would not shrink it, and so does the test
    // helper's counterpart in the parser.
    const name = nameTable([[1, 'Woffy'], [2, 'Italic'], [10, 'a'.repeat(200)]]);
    expect(deflateSync(name).length).toBeLessThan(name.length);
    const compressed = new Uint8Array(deflateSync(name));
    const out = new Uint8Array(44 + 20 + compressed.length);
    const view = new DataView(out.buffer);
    out.set([0x77, 0x4f, 0x46, 0x46], 0); // wOFF
    view.setUint16(12, 1);
    const rec = 44;
    for (let c = 0; c < 4; c++) out[rec + c] = 'name'.charCodeAt(c);
    view.setUint32(rec + 4, 64);
    view.setUint32(rec + 8, compressed.length);
    view.setUint32(rec + 12, name.length);
    out.set(compressed, 64);

    expect(detectFontMeta(out, 'x.woff')).toEqual({
      family: 'Woffy',
      style: 'italic',
      weight: '400',
      source: 'tables',
    });
  });

  it.each([-1, 1])('rejects WOFF output that differs from origLength by %i', (difference) => {
    const name = nameTable([[1, 'Woffy'], [10, 'a'.repeat(100)]]);
    const bytes = buildWoff([['name', name]]);
    new DataView(bytes.buffer).setUint32(56, name.length + difference);
    expect(() => detectFontMeta(bytes, 'x.woff')).toThrow(InvalidWoffError);
  });

  it.each([0, 4])('rejects duplicate or overlapping WOFF ranges (offset +%i)', (delta) => {
    const bytes = buildWoff([
      ['name', nameTable([[1, 'Woffy']])],
      ['junk', new Uint8Array(8)],
    ], false);
    const view = new DataView(bytes.buffer);
    view.setUint32(68, view.getUint32(48) + delta);
    expect(() => detectFontMeta(bytes, 'x.woff')).toThrow(InvalidWoffError);
  });

  it('rejects duplicate WOFF tags even with disjoint ranges', () => {
    const bytes = buildWoff([['name', nameTable([[1, 'Woffy']])], ['name', new Uint8Array(8)]]);
    expect(() => detectFontMeta(bytes, 'x.woff')).toThrow(InvalidWoffError);
  });

  it.each([0, 1, 2, 3])('rejects invalid WOFF directory bounds or lengths (%i)', (kind) => {
    const bytes = buildWoff([['name', nameTable([[1, 'Woffy']])]], false);
    const view = new DataView(bytes.buffer);
    if (kind === 0) view.setUint16(12, 0xffff);
    if (kind === 1) view.setUint32(48, 44);
    if (kind === 2) view.setUint32(52, bytes.length);
    if (kind === 3) view.setUint32(56, view.getUint32(52) - 1);
    expect(() => detectFontMeta(bytes, 'x.woff')).toThrow(InvalidWoffError);
  });

  it('accepts large declared lengths on unused WOFF tables', () => {
    const bytes = buildWoff([['name', nameTable([[1, 'Woffy']])], ['junk', new Uint8Array(8)]]);
    new DataView(bytes.buffer).setUint32(76, 4 * MAX_FONT_BYTES + 1);
    expect(detectFontMeta(bytes, 'x.woff')).toMatchObject({ family: 'Woffy', source: 'tables' });
  });

  it('caps total declared output of inflated WOFF tables', () => {
    // Highly compressible name table: declared output far exceeds 4x the upload.
    const bytes = buildWoff([['name', nameTable([[1, 'Woffy'], [10, 'a'.repeat(4000)]])]]);
    expect(bytes.length * 4).toBeLessThan(4000);
    expect(() => detectFontMeta(bytes, 'x.woff')).toThrow(InvalidWoffError);
  });

  it('does not inflate unused WOFF tables', () => {
    const bytes = buildWoff([['name', nameTable([[1, 'Woffy']])], ['glyf', new Uint8Array([1, 2, 3, 4])]]);
    // Not a zlib stream, but unused table content is never inspected.
    new DataView(bytes.buffer).setUint32(76, 8);
    expect(detectFontMeta(bytes, 'x.woff')).toMatchObject({ family: 'Woffy', source: 'tables' });
  });

  it.each([true, false])('reads all three WOFF metadata tables (compressed: %s)', (compress) => {
    const bytes = buildWoff([
      ['OS/2', os2Table({ weightClass: 400, italic: true })],
      ['name', nameTable([[1, 'Woffy']])],
      ['fvar', fvarTable([['wght', 300, 400, 800]])],
    ], compress);
    expect(detectFontMeta(bytes, 'x.woff')).toEqual({
      family: 'Woffy', style: 'italic', weight: '300 800', source: 'tables',
    });
  });

  it('uses the filename for WOFF2 and for files it cannot parse', () => {
    const woff2 = new TextEncoder().encode('wOF2 not really a font');
    expect(detectFontMeta(woff2, 'Lora-Italic-VariableFont_wght.woff2')).toMatchObject({
      family: 'Lora',
      style: 'italic',
      weight: '100 900',
      source: 'filename',
    });

    const truncated = new Uint8Array([0, 1, 0, 0, 0, 9]); // claims 9 tables, has none
    expect(detectFontMeta(truncated, 'Roboto-Medium.ttf')).toMatchObject({
      family: 'Roboto',
      weight: '500',
      source: 'filename',
    });
  });

  it('trusts a variable filename over a single OS/2 weight when fvar is missing', () => {
    const bytes = buildSfnt([
      ['OS/2', os2Table({ weightClass: 400, italic: false })],
      ['name', nameTable([[1, 'Faustina'], [2, 'Regular']])],
    ]);
    expect(detectFontMeta(bytes, 'Faustina-VariableFont_wght.ttf').weight).toBe('100 900');
  });
});
