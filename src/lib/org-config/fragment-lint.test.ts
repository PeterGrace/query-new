import { describe, expect, it } from 'vitest';
import { fragmentDiagnostics, parseIssuePath } from './fragment-lint';

/** Lint for one item's or section's YAML: syntax errors, and the save's issues mapped onto it by path. */

const GLOSSARY_TERM = '# kept\nterm: ARR\ndefinition: Annual recurring revenue\n';

describe('parseIssuePath', () => {
  it('reads keys and indexes', () => {
    expect(parseIssuePath('metrics[0].composite.of[1]')).toEqual(['metrics', 0, 'composite', 'of', 1]);
    expect(parseIssuePath('dashboardSourceNotes')).toEqual(['dashboardSourceNotes']);
    expect(parseIssuePath('')).toEqual([]);
  });
});

describe('fragmentDiagnostics', () => {
  it("puts an issue under the item on its field's line, and leaves the others unplaced", () => {
    const issues = [
      { path: 'glossary[2].definition', message: 'Too vague' },
      { path: 'glossary[1].definition', message: 'Another item' },
      { path: 'metrics[0].cube', message: 'Elsewhere' },
    ];
    const { diagnostics, unplaced } = fragmentDiagnostics(GLOSSARY_TERM, ['glossary', 2], issues);
    expect(diagnostics).toEqual([{ line: 3, message: 'Too vague' }]);
    expect(unplaced.map((i) => i.message)).toEqual(['Another item', 'Elsewhere']);
  });

  it("puts an issue on the item itself, or on a field it lacks, on its first line that isn't a comment", () => {
    const { diagnostics } = fragmentDiagnostics(GLOSSARY_TERM, ['glossary', 0], [
      { path: 'glossary[0]', message: 'Whole item' },
      { path: 'glossary[0].missing.deeper', message: 'Missing field' },
    ]);
    expect(diagnostics).toEqual([
      { line: 2, message: 'Whole item' },
      { line: 2, message: 'Missing field' },
    ]);
  });

  it("maps into a section's list by index", () => {
    const yaml = '- one\n- two\n- three\n';
    expect(fragmentDiagnostics(yaml, ['metricsDocTopics'], [{ path: 'metricsDocTopics[2]', message: 'Empty' }]).diagnostics).toEqual([{ line: 3, message: 'Empty' }]);
  });

  it('reports syntax errors by line, and then places no issue', () => {
    const { diagnostics, unplaced } = fragmentDiagnostics('term: ARR\ndefinition: [unclosed\n', ['glossary', 0], [{ path: 'glossary[0].term', message: 'x' }]);
    expect(diagnostics).toHaveLength(1);
    expect(diagnostics[0].line).toBeGreaterThanOrEqual(2);
    expect(unplaced).toHaveLength(1);
  });
});
