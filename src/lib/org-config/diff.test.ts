import { describe, expect, it } from 'vitest';
import { diffLines, diffOrgConfigFiles, unifiedDiff, type DiffHunk } from './diff';

/** A hunk as `diff -u` prints it, to compare against known output. */
function render(hunks: DiffHunk[]): string {
  return hunks
    .map((h) => [
      `@@ -${h.oldStart},${h.oldLines} +${h.newStart},${h.newLines} @@`,
      ...h.lines.map((l) => (l.kind === 'add' ? '+' : l.kind === 'remove' ? '-' : ' ') + l.text),
    ].join('\n'))
    .join('\n');
}

const lines = (n: number, from = 1) => Array.from({ length: n }, (_, i) => `line ${i + from}`);
const text = (ls: string[]) => ls.join('\n') + '\n';

describe('diffLines', () => {
  it('keeps equal text as context, ignoring only a final newline', () => {
    expect(diffLines('a\nb\n', 'a\nb')).toEqual([
      { kind: 'context', text: 'a' },
      { kind: 'context', text: 'b' },
    ]);
    expect(diffLines('', '')).toEqual([]);
  });

  it('finds the longest common subsequence, removals before additions', () => {
    const ops = diffLines('a\nb\nc\nd\n', 'a\nx\nc\nd\ny\n').map((l) => `${l.kind[0]}${l.text}`);
    expect(ops).toEqual(['ca', 'rb', 'ax', 'cc', 'cd', 'ay']);
  });

  it('aligns moved and repeated lines on the common subsequence', () => {
    const ops = diffLines('x\na\nb\nx\n', 'a\nx\nb\nx\n');
    expect(ops.filter((l) => l.kind === 'context')).toHaveLength(3);
    expect(ops.filter((l) => l.kind !== 'context')).toHaveLength(2);
  });

  // Past V8's ~125K-argument limit, which push(...lines) would hit.
  it('handles a differing middle of 200,000 lines', () => {
    const ops = diffLines('', text(lines(200_000)));
    expect(ops).toHaveLength(200_000);
    expect(ops.every((l) => l.kind === 'add')).toBe(true);
  });

  it('handles an unchanged suffix of 200,000 lines', () => {
    const rest = lines(200_000);
    const ops = diffLines(text(['a', ...rest]), text(['b', ...rest]));
    expect(ops).toHaveLength(200_002);
    expect(ops.slice(0, 2).map((l) => `${l.kind[0]}${l.text}`)).toEqual(['ra', 'ab']);
    expect(ops.at(-1)).toEqual({ kind: 'context', text: 'line 200000' });
  });

  it('treats everything as added or removed against an empty file', () => {
    expect(diffLines('', 'a\nb')).toEqual([
      { kind: 'add', text: 'a' },
      { kind: 'add', text: 'b' },
    ]);
    expect(diffLines('a', '').map((l) => l.kind)).toEqual(['remove']);
  });

  it('falls back to remove-then-add past the size cap, keeping prefix and suffix', () => {
    const before = text(['head', ...lines(2100, 1), 'tail']);
    const after = text(['head', ...lines(2100, 5000), 'tail']);
    const ops = diffLines(before, after);
    expect(ops[0]).toEqual({ kind: 'context', text: 'head' });
    expect(ops[ops.length - 1]).toEqual({ kind: 'context', text: 'tail' });
    expect(ops.slice(1, 2101).every((l) => l.kind === 'remove')).toBe(true);
    expect(ops.slice(2101, 4201).every((l) => l.kind === 'add')).toBe(true);
  });
});

describe('unifiedDiff', () => {
  it('returns no hunks for equal text', () => {
    expect(unifiedDiff('a\nb\n', 'a\nb\n')).toEqual([]);
  });

  it('matches diff -u for a change in the middle of a long file', () => {
    const before = lines(20);
    const after = [...before];
    after[9] = 'changed';
    expect(render(unifiedDiff(text(before), text(after)))).toBe(
      ['@@ -7,7 +7,7 @@', ' line 7', ' line 8', ' line 9', '-line 10', '+changed', ' line 11', ' line 12', ' line 13'].join('\n'),
    );
  });

  it('merges changes whose context overlaps and splits ones further apart', () => {
    const before = lines(30);
    const close = [...before];
    close[4] = 'x';
    close[10] = 'y';
    expect(unifiedDiff(text(before), text(close))).toHaveLength(1);
    const far = [...before];
    far[4] = 'x';
    far[20] = 'y';
    const hunks = unifiedDiff(text(before), text(far));
    expect(hunks.map((h) => [h.oldStart, h.oldLines, h.newStart, h.newLines])).toEqual([
      [2, 7, 2, 7],
      [18, 7, 18, 7],
    ]);
  });

  it('numbers pure additions and removals like diff -u', () => {
    expect(render(unifiedDiff('', 'a\nb\n'))).toBe('@@ -0,0 +1,2 @@\n+a\n+b');
    expect(render(unifiedDiff('a\nb\n', ''))).toBe('@@ -1,2 +0,0 @@\n-a\n-b');
    expect(render(unifiedDiff('a\n', 'a\nb\n', 0))).toBe('@@ -1,0 +2,1 @@\n+b');
  });
});

describe('diffOrgConfigFiles', () => {
  it('lists only the changed files, with counts, against nothing for the first version', () => {
    const after = { orgYaml: 'org:\n  id: acme\n', semanticYaml: '', knowledgeMd: 'Facts.\n' };
    expect(diffOrgConfigFiles(null, after).map(({ file, added, removed }) => ({ file, added, removed }))).toEqual([
      { file: 'org.yaml', added: 2, removed: 0 },
      { file: 'knowledge.md', added: 1, removed: 0 },
    ]);
    expect(diffOrgConfigFiles(after, { ...after, knowledgeMd: 'More facts.\n' }).map((f) => [f.file, f.added, f.removed])).toEqual([
      ['knowledge.md', 1, 1],
    ]);
    expect(diffOrgConfigFiles(after, after)).toEqual([]);
  });
});
