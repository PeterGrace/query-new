import * as Y from 'yjs';
import { isSafeCssValue } from '@/lib/org-config/css-value';

// Attribute values no editor makes, which break every editor that opens the
// paper: lowlight lower-cases a code block's language, and prosemirror-tables
// lays a table's cells out over a map of every column and row they span.
// /sync also refuses inline colours that could inject CSS or load a URL.

export function isSafePaperColor(value: unknown): value is string {
  return typeof value === 'string' && isSafeCssValue(value);
}

/** Columns or rows one table cell may span. */
export const MAX_CELL_SPAN = 1000;

function spanOk(value: unknown): boolean {
  return Number.isInteger(value) && (value as number) >= 1 && (value as number) <= MAX_CELL_SPAN;
}

/** Why the update can't be stored, or null. Throws on what isn't a Yjs update. */
export function refusedAttribute(update: Uint8Array): string | null {
  for (const struct of Y.decodeUpdate(update).structs) {
    if (!(struct instanceof Y.Item)) continue;
    const content = struct.content;
    if (content instanceof Y.ContentFormat && /^(textStyle|highlight)(?:--[a-zA-Z0-9+/=]{8})?$/.test(content.key)) {
      const color = (content.value as { color?: unknown } | null)?.color;
      if (color != null && !isSafePaperColor(color)) return 'text color must be a safe CSS value';
    }
    if (struct.parentSub === null || content instanceof Y.ContentDeleted) continue;
    const key = struct.parentSub;
    if (key !== 'language' && key !== 'colspan' && key !== 'rowspan') continue;
    // A binary value or a shared type is never one of these.
    const value = struct.content instanceof Y.ContentAny ? struct.content.arr[0] : struct.content;
    if (key === 'language' ? value != null && typeof value !== 'string' : !spanOk(value)) {
      return key === 'language' ? 'a code block language must be text' : `${key} must be a whole number from 1 to ${MAX_CELL_SPAN}`;
    }
  }
  return null;
}
