import { isMap, isScalar, isSeq, LineCounter, parseDocument } from 'yaml';

// Outlines of the org config files for Settings → Admin → Config files: what
// the sidebar lists and where each entry starts (1-based line).

export interface OutlineEntry {
  label: string;
  line: number;
  /** 1 for a top-level entry; markdown headings use their level. */
  depth: number;
}

const FENCE = /^ {0,3}(`{3,}|~{3,})/;
// Only the opening run is matched by the regex: [\s\S]* takes the rest in one
// step (so $ can't fail and backtrack, even on a \r), and the closing #s are
// stripped in code. A lazy text group before an optional closing run was
// quadratic on long lines of spaces.
const ATX = /^ {0,3}(#{1,6})(?:[ \t]([\s\S]*))?$/;

const isBlank = (c: string) => c === ' ' || c === '\t' || c === '\r';

/** An ATX heading's level and text (closing #s and spaces dropped); null when `line` isn't one. Linear in the line. */
export function parseAtxHeading(line: string): { depth: number; text: string } | null {
  const m = ATX.exec(line);
  if (!m) return null;
  const rest = m[2] ?? '';
  let end = rest.length;
  while (end > 0 && isBlank(rest[end - 1])) end--;
  // An optional closing run of #s, preceded by a space or tab (or nothing).
  let hashes = end;
  while (hashes > 0 && rest[hashes - 1] === '#') hashes--;
  if (hashes < end && (hashes === 0 || isBlank(rest[hashes - 1]))) end = hashes;
  let start = 0;
  while (start < end && isBlank(rest[start])) start++;
  while (end > start && isBlank(rest[end - 1])) end--;
  return { depth: m[1].length, text: rest.slice(start, end) };
}
const SETEXT = /^ {0,3}(=+|-+)[ \t]*$/;
// Lines that can't be a setext heading's text: they start their own block.
const NOT_PARAGRAPH = /^ {0,3}(?:[-*+>]|\d+[.)]|#|<|\||`{3}|~{3})|^\s*$|^ {4}/;

/**
 * For each line, whether it is fenced code or a fence: a run of 3 or more `
 * or ~ opens a fence, and only a run of the same character at least as long
 * closes it, so a ``` line inside a ```` block is code. Shared by the outline
 * and agent proposals' heading lookup (proposals.ts), so both read one file alike.
 */
export function fencedLines(lines: readonly string[]): boolean[] {
  let fence: string | null = null;
  return lines.map((line) => {
    const run = FENCE.exec(line)?.[1];
    if (fence) {
      if (run && run[0] === fence[0] && run.length >= fence.length) fence = null;
      return true;
    }
    if (run) {
      fence = run;
      return true;
    }
    return false;
  });
}

/** knowledge.md's headings, outside fenced code. */
export function markdownOutline(text: string): OutlineEntry[] {
  const lines = text.split('\n');
  const out: OutlineEntry[] = [];
  const fenced = fencedLines(lines);
  lines.forEach((line, i) => {
    if (fenced[i]) return;
    const atx = parseAtxHeading(line);
    if (atx) {
      if (atx.text) out.push({ label: atx.text, line: i + 1, depth: atx.depth });
      return;
    }
    const setext = SETEXT.exec(line);
    const previous = lines[i - 1];
    if (setext && i > 0 && !NOT_PARAGRAPH.test(previous)) {
      out.push({ label: previous.trim(), line: i, depth: setext[1][0] === '=' ? 1 : 2 });
    }
  });
  return out;
}

// The key that names a list item, in order of preference: cubes and metrics
// have a name, glossary entries a term, reference queries a question.
const ITEM_LABEL_KEYS = ['name', 'term', 'question', 'id', 'title', 'heading', 'table', 'label', 'key', 'type'];

function scalarText(value: unknown): string | null {
  if (typeof value === 'string') return value.trim() || null;
  if (typeof value === 'number' || typeof value === 'boolean') return String(value);
  return null;
}

/**
 * A YAML file's top-level keys and, under each that holds a list, its items by
 * name (as `name`, `term`, ...). A file that doesn't parse outlines as far as it goes.
 */
export function yamlOutline(text: string): OutlineEntry[] {
  const lines = new LineCounter();
  let doc;
  try {
    doc = parseDocument(text, { lineCounter: lines });
  } catch {
    return [];
  }
  const lineAt = (range?: [number, number, number] | null) => (range ? lines.linePos(range[0]).line : null);
  if (!isMap(doc.contents)) return [];
  const out: OutlineEntry[] = [];
  for (const pair of doc.contents.items) {
    if (!isScalar(pair.key)) continue;
    const keyLine = lineAt(pair.key.range);
    if (keyLine === null) continue;
    out.push({ label: String(pair.key.value), line: keyLine, depth: 1 });
    if (!isSeq(pair.value)) continue;
    pair.value.items.forEach((item, index) => {
      const line = lineAt((item as { range?: [number, number, number] } | null)?.range);
      if (line === null) return;
      let label: string | null = null;
      if (isMap(item)) {
        for (const name of ITEM_LABEL_KEYS) {
          const value = item.get(name);
          label = scalarText(isScalar(value) ? value.value : value);
          if (label) break;
        }
      } else if (isScalar(item)) {
        label = scalarText(item.value);
      }
      const short = label && label.length > 60 ? `${label.slice(0, 57)}…` : label;
      out.push({ label: short ?? `[${index}]`, line, depth: 2 });
    });
  }
  return out;
}
