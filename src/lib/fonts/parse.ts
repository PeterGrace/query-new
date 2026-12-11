import { inflateSync } from 'node:zlib';
import { MAX_FONT_BYTES, type FontMediaType, type FontStyle } from './types';

/**
 * Minimal font-file inspection: enough to pre-fill the family name, style and
 * weight for an upload so the person adding a font doesn't have to type them.
 *
 * Reads the SFNT table directory of a TrueType/OpenType file (or a WOFF, whose
 * tables are individually zlib-compressed) and looks at:
 *   - `name`  → family (typographic family 16, else family 1) and subfamily
 *   - `OS/2`  → italic bit, default weight class
 *   - `fvar`  → the `wght` axis range for variable fonts
 *
 * WOFF2 packs every table into one Brotli stream with transformed glyph data,
 * so it is not parsed here — those fall back to the filename heuristic. Any
 * metadata parse failure also falls back; invalid WOFF table directories or
 * compressed tables are rejected before metadata parsing.
 */

export interface DetectedFontMeta {
  family: string;
  style: FontStyle;
  /** CSS `font-weight` descriptor. */
  weight: string;
  /** Where the values came from — surfaced so the UI can nudge a manual check. */
  source: 'tables' | 'filename';
}

/** Sniffs the container from its magic bytes. `null` when it is not a font we accept. */
export function detectFontMediaType(bytes: Uint8Array): FontMediaType | null {
  if (bytes.length < 4) return null;
  const tag = String.fromCharCode(bytes[0], bytes[1], bytes[2], bytes[3]);
  if (tag === 'OTTO') return 'font/otf';
  if (tag === 'wOFF') return 'font/woff';
  if (tag === 'wOF2') return 'font/woff2';
  if (tag === 'true' || tag === 'ttcf') return 'font/ttf';
  if (bytes[0] === 0 && bytes[1] === 1 && bytes[2] === 0 && bytes[3] === 0) return 'font/ttf';
  return null;
}

const WEIGHT_WORDS: Array<[RegExp, number]> = [
  [/\b(?:hairline|thin)\b/i, 100],
  [/\b(?:extra|ultra)[-\s]?light\b/i, 200],
  [/\blight\b/i, 300],
  [/\b(?:regular|normal|book|roman)\b/i, 400],
  [/\bmedium\b/i, 500],
  [/\b(?:semi|demi)[-\s]?bold\b/i, 600],
  [/\b(?:extra|ultra)[-\s]?bold\b/i, 800],
  [/\bbold\b/i, 700],
  [/\b(?:black|heavy)\b/i, 900],
];

function weightFromWords(text: string): number | null {
  for (const [pattern, weight] of WEIGHT_WORDS) {
    if (pattern.test(text)) return weight;
  }
  return null;
}

/**
 * Guesses metadata from a filename such as `Faustina-Italic-VariableFont_wght.ttf`
 * or `Inter-SemiBold.woff2`. Exported for tests and for the WOFF2 fallback.
 */
export function detectFromFileName(fileName: string): DetectedFontMeta {
  const base = fileName.replace(/\.[a-z0-9]+$/i, '');
  // Google Fonts variable downloads carry the axis list after an underscore.
  const [nameAndStyle, axes = ''] = base.split('_', 2);
  const parts = nameAndStyle.split(/[-\s]+/).filter(Boolean);
  // "SemiBoldItalic" → "Semi Bold Italic" so the word-boundary patterns match.
  const styleWords = parts.slice(1).join(' ').replace(/([a-z])([A-Z])/g, '$1 $2');

  const isVariable = /variablefont/i.test(nameAndStyle) || /wght/i.test(axes);
  const italic = /italic|oblique/i.test(styleWords);
  const weight = isVariable ? '100 900' : String(weightFromWords(styleWords) ?? 400);

  // CamelCase → words for the family ("PlayfairDisplay" → "Playfair Display").
  const family = (parts[0] || 'Uploaded Font').replace(/([a-z])([A-Z])/g, '$1 $2');

  return { family, style: italic ? 'italic' : 'normal', weight, source: 'filename' };
}

interface SfntTable {
  tag: string;
  data: DataView;
}

function readTag(view: DataView, offset: number): string {
  return String.fromCharCode(
    view.getUint8(offset),
    view.getUint8(offset + 1),
    view.getUint8(offset + 2),
    view.getUint8(offset + 3),
  );
}

function sliceView(bytes: Uint8Array, offset: number, length: number): DataView | null {
  if (offset < 0 || length < 0 || offset + length > bytes.byteLength) return null;
  return new DataView(bytes.buffer, bytes.byteOffset + offset, length);
}

/** Table directory of a plain SFNT (TTF/OTF). For collections, the first font. */
function readSfntTables(bytes: Uint8Array): Map<string, SfntTable> {
  const view = new DataView(bytes.buffer, bytes.byteOffset, bytes.byteLength);
  let offset = 0;
  if (readTag(view, 0) === 'ttcf') {
    offset = view.getUint32(12); // first font's OffsetTable
  }
  const numTables = view.getUint16(offset + 4);
  const tables = new Map<string, SfntTable>();
  for (let i = 0; i < numTables; i++) {
    const rec = offset + 12 + i * 16;
    if (rec + 16 > bytes.byteLength) break;
    const tag = readTag(view, rec);
    const tableOffset = view.getUint32(rec + 8);
    const length = view.getUint32(rec + 12);
    const data = sliceView(bytes, tableOffset, length);
    if (data) tables.set(tag, { tag, data });
  }
  return tables;
}

export class InvalidWoffError extends Error {
  constructor() {
    super('Invalid WOFF font');
  }
}

const INFLATED_TAGS = new Set(['name', 'OS/2', 'fvar']);

/** Validate all records before inflating only the tables parseTables reads. */
function readWoffTables(bytes: Uint8Array): Map<string, SfntTable> {
  try {
    const view = new DataView(bytes.buffer, bytes.byteOffset, bytes.byteLength);
    const numTables = view.getUint16(12);
    const directoryEnd = 44 + numTables * 20;
    if (directoryEnd > bytes.byteLength) throw new InvalidWoffError();
    const records: Array<{ tag: string; offset: number; compLength: number; origLength: number }> = [];
    const tags = new Set<string>();
    // Bound both per-upload amplification and the absolute output budget of
    // the tables actually inflated; untouched tables cost nothing.
    const maxTotalLength = 4 * Math.min(bytes.byteLength, MAX_FONT_BYTES);
    let totalLength = 0;
    for (let i = 0; i < numTables; i++) {
      const rec = 44 + i * 20;
      const tag = readTag(view, rec);
      const offset = view.getUint32(rec + 4);
      const compLength = view.getUint32(rec + 8);
      const origLength = view.getUint32(rec + 12);
      if (INFLATED_TAGS.has(tag)) totalLength += origLength;
      if (tags.has(tag) || offset < directoryEnd || compLength === 0 ||
          compLength > origLength || offset + compLength > bytes.byteLength ||
          totalLength > maxTotalLength) {
        throw new InvalidWoffError();
      }
      tags.add(tag);
      records.push({ tag, offset, compLength, origLength });
    }
    records.sort((a, b) => a.offset - b.offset);
    let end = directoryEnd;
    for (const record of records) {
      if (record.offset < end) throw new InvalidWoffError();
      end = record.offset + record.compLength;
    }

    const tables = new Map<string, SfntTable>();
    for (const { tag, offset, compLength, origLength } of records) {
      if (tag !== 'name' && tag !== 'OS/2' && tag !== 'fvar') continue;
      const raw = bytes.subarray(offset, offset + compLength);
      const table = compLength < origLength ? inflateSync(raw, { maxOutputLength: origLength }) : raw;
      if (table.byteLength !== origLength) throw new InvalidWoffError();
      tables.set(tag, {
        tag,
        data: new DataView(table.buffer, table.byteOffset, table.byteLength),
      });
    }
    return tables;
  } catch {
    throw new InvalidWoffError();
  }
}

function decodeUtf16BE(view: DataView, offset: number, length: number): string {
  let out = '';
  for (let i = 0; i + 1 < length; i += 2) {
    out += String.fromCharCode(view.getUint16(offset + i));
  }
  return out;
}

function decodeLatin1(view: DataView, offset: number, length: number): string {
  let out = '';
  for (let i = 0; i < length; i++) out += String.fromCharCode(view.getUint8(offset + i));
  return out;
}

/**
 * Reads the requested name IDs from a `name` table. Prefers the Windows
 * Unicode English record, then any Windows record, then Macintosh Roman.
 */
function readNames(name: DataView, ids: number[]): Map<number, string> {
  const count = name.getUint16(2);
  const stringOffset = name.getUint16(4);
  const best = new Map<number, { rank: number; value: string }>();
  const wanted = new Set(ids);
  // Records may alias one string. Non-aliased strings sum to at most the table
  // size, so that is the decode budget; empty results never enter `best`.
  let decodeBudget = name.byteLength;

  for (let i = 0; i < count; i++) {
    const rec = 6 + i * 12;
    if (rec + 12 > name.byteLength) break;
    const platformId = name.getUint16(rec);
    const encodingId = name.getUint16(rec + 2);
    const languageId = name.getUint16(rec + 4);
    const nameId = name.getUint16(rec + 6);
    const length = name.getUint16(rec + 8);
    const offset = stringOffset + name.getUint16(rec + 10);
    if (!wanted.has(nameId) || offset + length > name.byteLength) continue;

    let rank: number;
    let unicode = false;
    if (platformId === 3 && (encodingId === 1 || encodingId === 10)) {
      rank = languageId === 0x409 ? 3 : 2;
      unicode = true;
    } else if (platformId === 0) {
      rank = 2;
      unicode = true;
    } else if (platformId === 1 && encodingId === 0) {
      rank = 1;
    } else {
      continue;
    }
    const current = best.get(nameId);
    if (current && rank <= current.rank) continue;
    decodeBudget -= length;
    if (decodeBudget < 0) break;
    const value = (unicode ? decodeUtf16BE(name, offset, length) : decodeLatin1(name, offset, length))
      .replace(/\0/g, '').trim();
    if (value) best.set(nameId, { rank, value });
  }

  const out = new Map<number, string>();
  for (const [id, { value }] of best) out.set(id, value);
  return out;
}

/** The `wght` axis range from `fvar`, as a CSS descriptor, or null if absent. */
function readVariableWeight(fvar: DataView): string | null {
  if (fvar.byteLength < 16) return null;
  const axesOffset = fvar.getUint16(4);
  const axisCount = fvar.getUint16(8);
  const axisSize = fvar.getUint16(10);
  for (let i = 0; i < axisCount; i++) {
    const rec = axesOffset + i * axisSize;
    if (rec + 20 > fvar.byteLength) break;
    if (readTag(fvar, rec) !== 'wght') continue;
    const min = Math.round(fvar.getInt32(rec + 4) / 65536);
    const max = Math.round(fvar.getInt32(rec + 12) / 65536);
    if (min >= 1 && max <= 1000 && min < max) return `${min} ${max}`;
    return null;
  }
  return null;
}

function parseTables(tables: Map<string, SfntTable>, fileName: string): DetectedFontMeta | null {
  const name = tables.get('name');
  if (!name) return null;

  const names = readNames(name.data, [1, 2, 16, 17]);
  const family = names.get(16) ?? names.get(1);
  if (!family) return null;
  const subfamily = names.get(17) ?? names.get(2) ?? '';

  let italic = /italic|oblique/i.test(subfamily);
  let weight: number | null = null;
  const os2 = tables.get('OS/2');
  if (os2 && os2.data.byteLength >= 64) {
    const fsSelection = os2.data.getUint16(62);
    if (fsSelection & 0x0001 || fsSelection & 0x0200) italic = true;
    const weightClass = os2.data.getUint16(4);
    if (weightClass >= 1 && weightClass <= 1000) weight = weightClass;
  }

  const fvar = tables.get('fvar');
  const variableWeight = fvar ? readVariableWeight(fvar.data) : null;
  const fallbackWeight = weight ?? weightFromWords(subfamily) ?? weightFromWords(fileName) ?? 400;

  return {
    family,
    style: italic ? 'italic' : 'normal',
    weight: variableWeight ?? String(fallbackWeight),
    source: 'tables',
  };
}

/**
 * Detects family / style / weight for an uploaded font. Invalid WOFF tables
 * throw InvalidWoffError; unreadable metadata falls back to the filename.
 */
export function detectFontMeta(bytes: Uint8Array, fileName: string): DetectedFontMeta {
  const fromFileName = detectFromFileName(fileName);
  const mediaType = detectFontMediaType(bytes);
  if (!mediaType || mediaType === 'font/woff2') return fromFileName;

  const woffTables = mediaType === 'font/woff' ? readWoffTables(bytes) : null;
  try {
    const tables = woffTables ?? readSfntTables(bytes);
    const parsed = parseTables(tables, fileName);
    if (!parsed) return fromFileName;
    // The name table rarely says "variable"; if the filename does and fvar was
    // missing or unreadable, trust the filename's range over a single weight.
    if (!parsed.weight.includes(' ') && fromFileName.weight.includes(' ')) {
      parsed.weight = fromFileName.weight;
    }
    return parsed;
  } catch {
    return fromFileName;
  }
}
