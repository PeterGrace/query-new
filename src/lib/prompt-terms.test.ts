import { describe, expect, it } from 'vitest';
import { promptTerms, scorePromptTerms } from './prompt-terms';

describe('promptTerms', () => {
  it("keeps a prompt's key words and drops the filler", () => {
    expect(promptTerms('Show me revenue by region for the last quarter?')).toEqual(['revenue', 'region', 'last', 'quarter']);
  });

  it('lowercases, de-duplicates and drops single characters', () => {
    expect(promptTerms('NPS, nps and a Q3 ARR — 2026')).toEqual(['nps', 'q3', 'arr', '2026']);
  });

  it('is empty for filler alone', () => {
    expect(promptTerms('what is the')).toEqual([]);
  });

  it('caps a long paste', () => {
    expect(promptTerms('one two three four five six seven eight nine ten')).toHaveLength(8);
  });
});

describe('scorePromptTerms', () => {
  it('counts title hits double, description hits once', () => {
    expect(scorePromptTerms(['revenue', 'region'], 'Revenue overview', 'Split by region')).toBe(3);
    expect(scorePromptTerms(['churn'], 'Revenue overview', null)).toBe(0);
  });
});
