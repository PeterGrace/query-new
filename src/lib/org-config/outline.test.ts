import { describe, expect, it } from 'vitest';
import { expectLinearTime } from '@/test-utils/timing';
import { fencedLines, markdownOutline, yamlOutline } from './outline';

describe('markdownOutline', () => {
  it('lists ATX and setext headings with their level and line, outside fenced code', () => {
    const text = [
      '# Acme', // 1
      '', // 2
      '## Fiscal year ##', // 3
      'Starts in February.', // 4
      '```md', // 5
      '# not a heading', // 6
      '```', // 7
      'Glossary', // 8
      '--------', // 9
      '- item', // 10
      '---', // 11
      '#nospace', // 12
      '    # indented code', // 13
      '~~~', // 14
      '## also code', // 15
      '~~~', // 16
      '### Last', // 17
    ].join('\n');
    expect(markdownOutline(text)).toEqual([
      { label: 'Acme', line: 1, depth: 1 },
      { label: 'Fiscal year', line: 3, depth: 2 },
      { label: 'Glossary', line: 8, depth: 2 },
      { label: 'Last', line: 17, depth: 3 },
    ]);
  });

  it('is empty for text without headings', () => {
    expect(markdownOutline('')).toEqual([]);
    expect(markdownOutline('Just facts.\n')).toEqual([]);
  });
});

describe('yamlOutline', () => {
  it('lists top-level keys and list items by their naming key', () => {
    const text = [
      '# comment', // 1
      'cubes:', // 2
      '  - name: SV_REVENUE', // 3
      '    description: Revenue', // 4
      '  - description: unnamed', // 5
      'glossary:', // 6
      '  - term: ARR', // 7
      '    definition: Annual recurring revenue', // 8
      'referenceQueries:', // 9
      '  - question: What was revenue last month?', // 10
      '    sql: SELECT 1', // 11
      'siblingTables:', // 12
      '  - fact_orders_daily vs _latest', // 13
      'compositeGuidance:', // 14
      '  heading: Overage', // 15
    ].join('\n');
    expect(yamlOutline(text)).toEqual([
      { label: 'cubes', line: 2, depth: 1 },
      { label: 'SV_REVENUE', line: 3, depth: 2 },
      { label: '[1]', line: 5, depth: 2 },
      { label: 'glossary', line: 6, depth: 1 },
      { label: 'ARR', line: 7, depth: 2 },
      { label: 'referenceQueries', line: 9, depth: 1 },
      { label: 'What was revenue last month?', line: 10, depth: 2 },
      { label: 'siblingTables', line: 12, depth: 1 },
      { label: 'fact_orders_daily vs _latest', line: 13, depth: 2 },
      { label: 'compositeGuidance', line: 14, depth: 1 },
    ]);
  });

  it('shortens long labels', () => {
    const [, item] = yamlOutline(`q:\n  - question: ${'x'.repeat(80)}\n`);
    expect(item.label).toHaveLength(58);
    expect(item.label.endsWith('…')).toBe(true);
  });

  it('outlines a file that stops parsing as far as it goes, and nothing for a non-mapping', () => {
    expect(yamlOutline('org:\n  id: acme\nbranding: [unclosed\n').map((e) => e.label)).toContain('org');
    expect(yamlOutline('- a\n- b\n')).toEqual([]);
    expect(yamlOutline('')).toEqual([]);
  });
});

describe('markdownOutline on adversarial input', () => {
  // The earlier ATX regex (a lazy text group before an optional closing run)
  // took seconds on these; the page outlines the file as it is typed. It was
  // cubic on these too (10 s at 1,600 chars on the \r line, 16 s on the 20
  // lines), and a synchronous call can't be interrupted, so they are timed
  // small: the \r line at 12 → 384 chars, the 20 lines at 25 → 800 each, the
  // other at 50 → 1,600.
  it.each<[string, (n: number) => string, number]>([
    ['a heading with a long run of spaces', (n) => `# a${' '.repeat(n)}b`, 50],
    ['a heading of spaces ending in \\r', (n) => `#${' '.repeat(n)}x\r`, 12],
    ['many such lines', (n) => Array.from({ length: 20 }, () => `## a${' '.repeat(n)}b`).join('\n'), 25],
  ])('outlines %s in linear time', (_name, input, size) => {
    expect(markdownOutline(input(10)).length).toBeGreaterThan(0);
    expectLinearTime((n) => {
      const text = input(n);
      return () => markdownOutline(text);
    }, size);
  });

  it('drops a closing run of #s only after a space, and reads a CRLF heading', () => {
    expect(markdownOutline('# A #\n## B#\n### C ##   \n#### #\n# D\r').map((e) => e.label)).toEqual(['A', 'B#', 'C', 'D']);
  });
});

describe('fencedLines', () => {
  it('closes a fence only with a run of the same character at least as long', () => {
    const lines = ['````', '```', '# in', '~~~~', '````', '# out', '~~~', '````', '~~~~', '# after'];
    expect(fencedLines(lines)).toEqual([true, true, true, true, true, false, true, true, true, false]);
    expect(markdownOutline(lines.join('\n')).map((e) => e.label)).toEqual(['out', 'after']);
  });
});
