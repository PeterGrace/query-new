import { describe, expect, it } from 'vitest';
import { escapeMrkdwnInChunks } from './mrkdwn';

describe('escapeMrkdwnInChunks', () => {
  it('keeps text that fits escaped in one piece', () => {
    expect(escapeMrkdwnInChunks('a < b', 10)).toEqual(['a &lt; b']);
  });

  it('cuts escaped text into pieces no longer than the limit', () => {
    const chunks = escapeMrkdwnInChunks('<'.repeat(10), 9);

    expect(chunks.every((c) => c.length <= 9)).toBe(true);
    expect(chunks.join('')).toBe('&lt;'.repeat(10));
  });

  it('never ends a piece inside an entity', () => {
    expect(escapeMrkdwnInChunks('abc<', 5)).toEqual(['abc', '&lt;']);
  });

  it('never splits a character that takes two UTF-16 units', () => {
    expect(escapeMrkdwnInChunks('abcd😀', 5)).toEqual(['abcd', '😀']);
  });

  it('cuts after the last newline inside the limit', () => {
    expect(escapeMrkdwnInChunks('one two\nthree four', 15)).toEqual(['one two\n', 'three four']);
  });

  it('cuts after the last space inside the limit when there is no newline', () => {
    expect(escapeMrkdwnInChunks('one two three', 10)).toEqual(['one two ', 'three']);
  });

  it('cuts a word longer than the limit between its characters', () => {
    expect(escapeMrkdwnInChunks('ab abcdefgh', 6)).toEqual(['ab ', 'abcdef', 'gh']);
  });

  it('does not cut after leading whitespace, leaving a blank piece', () => {
    expect(escapeMrkdwnInChunks(' abcdefg', 5)).toEqual([' abcd', 'efg']);
  });

  it('gives no pieces for empty text', () => {
    expect(escapeMrkdwnInChunks('', 10)).toEqual([]);
  });

  it('refuses a limit too short to hold &amp;', () => {
    expect(() => escapeMrkdwnInChunks('<<', 4)).toThrow(RangeError);
  });

  it('keeps every piece within a limit just long enough for &amp;', () => {
    const chunks = escapeMrkdwnInChunks('&<>&', 5);

    expect(chunks).toEqual(['&amp;', '&lt;', '&gt;', '&amp;']);
  });
});
