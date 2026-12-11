import { readFileSync } from 'node:fs';
import { describe, expect, it } from 'vitest';
import { RATCHETED, addedErrors, errorCounts, parseNameStatus } from '../../../scripts/lint-changed.mjs';

// scripts/lint-changed.mjs, the lint workflow's check.

const error = (ruleId: string | null, line = 1) => ({ severity: 2, ruleId, line, column: 1, message: `${ruleId} at ${line}` });
const warning = (ruleId: string) => ({ severity: 1, ruleId, line: 1, column: 1, message: ruleId });

describe('parseNameStatus', () => {
  it('maps a renamed file to its old path, and a new or copied one to none', () => {
    const output = ['M', 'src/a.ts', 'R087', 'src/old.ts', 'src/new.ts', 'A', 'src/added.ts', 'C100', 'src/x.ts', 'src/copy.ts', ''].join('\0');
    expect(parseNameStatus(output)).toEqual([
      { path: 'src/a.ts', basePath: 'src/a.ts' },
      { path: 'src/new.ts', basePath: 'src/old.ts' },
      { path: 'src/added.ts', basePath: null },
      { path: 'src/copy.ts', basePath: null },
    ]);
  });
});

describe('errorCounts', () => {
  it('counts errors per rule, a parse error as fatal, and no warnings', () => {
    expect(errorCounts([error('a'), error('a'), error(null), warning('a')])).toEqual(new Map([['a', 2], ['fatal', 1]]));
  });
});

describe('addedErrors', () => {
  it('passes a file that keeps the errors it had at base, wherever they moved', () => {
    expect(addedErrors([{ path: 'f.tsx', messages: [error('react-hooks/set-state-in-effect', 90)], baseMessages: [error('react-hooks/set-state-in-effect', 40)] }])).toEqual([]);
  });

  it('passes a file that fixes some of them', () => {
    expect(addedErrors([{ path: 'f.tsx', messages: [error('r')], baseMessages: [error('r'), error('r')] }])).toEqual([]);
  });

  it('fails one more error of a rule the file already broke, listing every error of that rule', () => {
    const messages = [error('r', 1), error('r', 2)];
    expect(addedErrors([{ path: 'f.tsx', messages, baseMessages: [error('r', 1)] }])).toEqual([{ path: 'f.tsx', rule: 'r', base: 1, now: 2, messages }]);
  });

  it('fails a new rule broken, and every error in a new file', () => {
    expect(addedErrors([
      { path: 'f.tsx', messages: [error('r'), error('s')], baseMessages: [error('r')] },
      { path: 'new.ts', messages: [error(null)], baseMessages: [] },
    ]).map(({ path, rule }) => `${path} ${rule}`)).toEqual(['f.tsx s', 'new.ts fatal']);
  });

  it('never fails on warnings', () => {
    expect(addedErrors([{ path: 'f.tsx', messages: [warning('w'), warning('w')], baseMessages: [] }])).toEqual([]);
  });

  it('fails a new warning of a ratcheted rule, and passes the ones the file had at base', () => {
    const rule = 'react-hooks/set-state-in-effect';
    expect(addedErrors([{ path: 'f.tsx', messages: [warning(rule)], baseMessages: [warning(rule)] }])).toEqual([]);
    expect(addedErrors([{ path: 'f.tsx', messages: [warning(rule), warning(rule)], baseMessages: [warning(rule)] }])).toEqual([
      { path: 'f.tsx', rule, base: 1, now: 2, messages: [warning(rule), warning(rule)] },
    ]);
  });
});

describe('RATCHETED', () => {
  it('is exactly the react-hooks rules eslint.config.mjs demotes to warnings', () => {
    const config = readFileSync(new URL('../../../eslint.config.mjs', import.meta.url), 'utf8');
    const demoted = [...config.matchAll(/"(react-hooks\/[^"]+)":\s*"warn"/g)].map((match) => match[1]);
    expect(demoted.sort()).toEqual([...RATCHETED].sort());
  });
});
