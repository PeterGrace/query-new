import { describe, expect, it } from 'vitest';
import { ANALYSIS_CODEMODE_PROMPT_SECTION, CODEMODE_PROMPT_SECTION, codemodeBehavior, resolveCodemodeMode } from './codemode';

describe('resolveCodemodeMode', () => {
  it('is on by default and off only for AGENT_CODEMODE=0', () => {
    expect(resolveCodemodeMode({})).toBe('only');
    expect(resolveCodemodeMode({ env: '1' })).toBe('only');
    expect(resolveCodemodeMode({ env: '0' })).toBe('off');
  });
});

describe('codemodeBehavior', () => {
  it("maps 'only' to zidane's only mode and 'off' to no codemode", () => {
    expect(codemodeBehavior('only')).toEqual({ mode: 'only' });
    expect(codemodeBehavior('off')).toBeUndefined();
  });
});

// Derived from the default section by replacement: a rewording there must fail here, not only in the goldens.
describe('ANALYSIS_CODEMODE_PROMPT_SECTION', () => {
  it('is the default section without sub-agents or the write-tools line', () => {
    expect(CODEMODE_PROMPT_SECTION).toContain('tools.spawn');
    expect(CODEMODE_PROMPT_SECTION).toContain('- Write tools');
    expect(ANALYSIS_CODEMODE_PROMPT_SECTION).not.toBe(CODEMODE_PROMPT_SECTION);
    expect(ANALYSIS_CODEMODE_PROMPT_SECTION).not.toContain('tools.spawn');
    expect(ANALYSIS_CODEMODE_PROMPT_SECTION).not.toContain('Write tools');
    expect(ANALYSIS_CODEMODE_PROMPT_SECTION).toContain('`await Promise.all([...])` over queries, table descriptions, or dbt lookups.');
  });
});
