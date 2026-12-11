import { describe, expect, it } from 'vitest';
import { computeStubs, parseRelativeImports, resolveRelative } from './stubs';

describe('parseRelativeImports', () => {
  it('reads default, named, aliased, and skips type-only and packages', () => {
    const code = [
      "import { useState } from 'react';",
      "import ArrTrend from './components/ArrTrend';",
      "import KpiRow, { KpiTile as Tile, type KpiProps } from './components/KpiRow';",
      "import type { Row } from './lib';",
      "import { money, pct } from '../lib';",
      "import * as util from './util';",
      "import { Page } from './qn';",
    ].join('\n');
    expect(parseRelativeImports(code)).toEqual([
      { source: './components/ArrTrend', defaultName: 'ArrTrend', named: [] },
      { source: './components/KpiRow', defaultName: 'KpiRow', named: ['KpiTile'] },
      { source: '../lib', defaultName: null, named: ['money', 'pct'] },
      { source: './util', defaultName: null, named: [] },
      { source: './qn', defaultName: null, named: ['Page'] },
    ]);
  });
});

describe('resolveRelative', () => {
  it('resolves against the importing file', () => {
    expect(resolveRelative('src/App.tsx', './components/Foo')).toBe('src/components/Foo');
    expect(resolveRelative('src/components/Foo.tsx', '../lib')).toBe('src/lib');
  });
});

describe('computeStubs', () => {
  const template = ['src/qn/index.ts', 'src/main.tsx'];

  it('stubs only missing targets', () => {
    const stubs = computeStubs(
      {
        'src/App.tsx': "import { Page } from './qn';\nimport ArrTrend from './components/ArrTrend';\nimport { KpiRow } from './components/KpiRow';\nimport { money } from './lib';",
        'src/lib.ts': 'export const money = () => "";',
      },
      template,
    );
    expect(Object.keys(stubs).sort()).toEqual(['src/components/ArrTrend.tsx', 'src/components/KpiRow.tsx']);
    expect(stubs['src/components/ArrTrend.tsx']).toContain('Building ArrTrend');
    expect(stubs['src/components/KpiRow.tsx']).toContain('export const KpiRow = __Building;');
  });

  it('gives non-component named imports an inert function', () => {
    const stubs = computeStubs({ 'src/App.tsx': "import { money, Chart } from './lib';" }, template);
    expect(stubs['src/lib.tsx']).toContain("export const money = (..._args: unknown[]): any => '';");
    expect(stubs['src/lib.tsx']).toContain('export const Chart = __Building;');
  });

  it('merges names imported from several files', () => {
    const stubs = computeStubs(
      {
        'src/App.tsx': "import { a } from './lib';",
        'src/components/X.tsx': "import { b } from '../lib';",
      },
      template,
    );
    expect(stubs['src/lib.tsx']).toMatch(/export const a[\s\S]*export const b/);
  });

  it('is empty once everything exists', () => {
    expect(
      computeStubs(
        { 'src/App.tsx': "import A from './components/A';", 'src/components/A.tsx': 'export default () => null;' },
        template,
      ),
    ).toEqual({});
  });
});
