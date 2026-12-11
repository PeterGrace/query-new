import type { OrgConfigFiles } from './loader';

// Line diffs of org config files for Settings → Admin → Config history. A
// plain LCS over the lines that differ: the common prefix and suffix are
// trimmed first, so a typical edit to a long file stays cheap.

export interface DiffLine {
  kind: 'context' | 'add' | 'remove';
  text: string;
}

/** One block of a unified diff. Starts are 1-based; with no lines on a side, its start is the line before (as in `diff -u`). */
export interface DiffHunk {
  oldStart: number;
  oldLines: number;
  newStart: number;
  newLines: number;
  lines: DiffLine[];
}

// Above this many LCS cells (rows × columns of the differing middle) the diff
// gives up on alignment and shows the middle as removed then added, rather
// than allocate hundreds of megabytes for a pathological pair of files.
const MAX_LCS_CELLS = 4_000_000;

/** A file's lines. A final newline doesn't make an extra empty line, so files differing only in it compare equal. */
function splitLines(text: string): string[] {
  if (text === '') return [];
  const lines = text.split('\n');
  if (lines[lines.length - 1] === '') lines.pop();
  return lines;
}

/** Every line of `before` and `after` in order, each kept (context), removed or added. */
export function diffLines(before: string, after: string): DiffLine[] {
  const a = splitLines(before);
  const b = splitLines(after);
  let prefix = 0;
  while (prefix < a.length && prefix < b.length && a[prefix] === b[prefix]) prefix++;
  let suffix = 0;
  while (suffix < a.length - prefix && suffix < b.length - prefix && a[a.length - 1 - suffix] === b[b.length - 1 - suffix]) suffix++;

  const midA = a.slice(prefix, a.length - suffix);
  const midB = b.slice(prefix, b.length - suffix);
  // Array spreads, not push(...lines): a call's arguments are capped (~125K in
  // V8), and a file can have more lines than that.
  return [
    ...a.slice(0, prefix).map((text): DiffLine => ({ kind: 'context', text })),
    ...diffMiddle(midA, midB),
    ...a.slice(a.length - suffix).map((text): DiffLine => ({ kind: 'context', text })),
  ];
}

function diffMiddle(a: string[], b: string[]): DiffLine[] {
  const n = a.length;
  const m = b.length;
  const removed = a.map((text): DiffLine => ({ kind: 'remove', text }));
  const added = b.map((text): DiffLine => ({ kind: 'add', text }));
  if (n === 0 || m === 0 || n * m > MAX_LCS_CELLS) return [...removed, ...added];

  // lcs[i * (m + 1) + j]: length of the longest common subsequence of a[i..] and b[j..].
  const width = m + 1;
  const lcs = new Uint32Array((n + 1) * width);
  for (let i = n - 1; i >= 0; i--) {
    for (let j = m - 1; j >= 0; j--) {
      lcs[i * width + j] = a[i] === b[j] ? lcs[(i + 1) * width + j + 1] + 1 : Math.max(lcs[(i + 1) * width + j], lcs[i * width + j + 1]);
    }
  }

  const out: DiffLine[] = [];
  let i = 0;
  let j = 0;
  while (i < n && j < m) {
    if (a[i] === b[j]) {
      out.push({ kind: 'context', text: a[i] });
      i++;
      j++;
    } else if (lcs[(i + 1) * width + j] >= lcs[i * width + j + 1]) {
      out.push(removed[i++]);
    } else {
      out.push(added[j++]);
    }
  }
  while (i < n) out.push(removed[i++]);
  while (j < m) out.push(added[j++]);
  return out;
}

/** The changes from `before` to `after` as unified-diff hunks with `context` lines around each; none when they're equal. */
export function unifiedDiff(before: string, after: string, context = 3): DiffHunk[] {
  const lines = diffLines(before, after);
  const changed = lines.flatMap((line, index) => (line.kind === 'context' ? [] : [index]));
  if (changed.length === 0) return [];

  // Group changed lines whose surrounding context would touch or overlap.
  const ranges: [number, number][] = [];
  for (const index of changed) {
    const last = ranges[ranges.length - 1];
    if (last && index - last[1] <= 2 * context + 1) last[1] = index;
    else ranges.push([index, index]);
  }

  // 0-based old/new line number at each position of `lines`.
  const oldAt: number[] = [];
  const newAt: number[] = [];
  let oldLine = 0;
  let newLine = 0;
  for (const line of lines) {
    oldAt.push(oldLine);
    newAt.push(newLine);
    if (line.kind !== 'add') oldLine++;
    if (line.kind !== 'remove') newLine++;
  }

  return ranges.map(([first, last]) => {
    const start = Math.max(0, first - context);
    const end = Math.min(lines.length - 1, last + context);
    const hunkLines = lines.slice(start, end + 1);
    const oldLines = hunkLines.filter((l) => l.kind !== 'add').length;
    const newLines = hunkLines.filter((l) => l.kind !== 'remove').length;
    return {
      oldStart: oldLines > 0 ? oldAt[start] + 1 : oldAt[start],
      oldLines,
      newStart: newLines > 0 ? newAt[start] + 1 : newAt[start],
      newLines,
      lines: hunkLines,
    };
  });
}

export type OrgConfigFileName = 'org.yaml' | 'semantic.yaml' | 'knowledge.md' | 'evals.yaml';

export interface OrgConfigFileDiff {
  file: OrgConfigFileName;
  hunks: DiffHunk[];
  added: number;
  removed: number;
}

const FILES: [OrgConfigFileName, keyof OrgConfigFiles][] = [
  ['org.yaml', 'orgYaml'],
  ['semantic.yaml', 'semanticYaml'],
  ['knowledge.md', 'knowledgeMd'],
  ['evals.yaml', 'evalsYaml'],
];

/** The files that differ from `before` (null: nothing, as before the first version) to `after`, in org.yaml, semantic.yaml, knowledge.md, evals.yaml order. */
export function diffOrgConfigFiles(before: OrgConfigFiles | null, after: OrgConfigFiles): OrgConfigFileDiff[] {
  return FILES.flatMap(([file, key]) => {
    const hunks = unifiedDiff(before?.[key] ?? '', after[key] ?? '');
    if (hunks.length === 0) return [];
    const lines = hunks.flatMap((h) => h.lines);
    return [{
      file,
      hunks,
      added: lines.filter((l) => l.kind === 'add').length,
      removed: lines.filter((l) => l.kind === 'remove').length,
    }];
  });
}
