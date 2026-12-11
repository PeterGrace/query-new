import { describe, expect, it } from 'vitest';
import { recoverEmptyAnswer } from './final-answer';

describe('recoverEmptyAnswer', () => {
  it('recovers the answer written in the same turn as a closing tool call', () => {
    // The eval run that surfaced this (table-routing-120): the final turn wrote
    // the answer and saved a memory file, then the next turn produced no text.
    const answer = '**Paid users drove 86% of token cost** over the last 14 days...';
    expect(recoverEmptyAnswer('', answer)).toBe(answer);
  });

  it('keeps a real answer', () => {
    expect(recoverEmptyAnswer('The answer.', 'Earlier narration.')).toBeNull();
  });

  it('returns null when there is nothing to recover', () => {
    expect(recoverEmptyAnswer('', null)).toBeNull();
    expect(recoverEmptyAnswer('', '  \n ')).toBeNull();
  });

  it('treats a whitespace-only answer as empty and trims the recovered text', () => {
    expect(recoverEmptyAnswer('  ', '\nThe answer.\n')).toBe('The answer.');
  });
});
