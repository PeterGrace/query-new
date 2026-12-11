import { describe, expect, it } from 'vitest';
import { excerpt, quoteMrkdwn } from './format';

describe('excerpt', () => {
  it('puts a comment on one line and cuts a long one', () => {
    expect(excerpt('a\n\n b')).toBe('a b');
    const long = excerpt('x'.repeat(500));
    expect(long.length).toBe(200);
    expect(long.endsWith('…')).toBe(true);
  });
});

describe('quoteMrkdwn', () => {
  it('quotes every line and escapes Slack control characters', () => {
    expect(quoteMrkdwn('one <!channel>\ntwo & three', 3000)).toBe('>one &lt;!channel&gt;\n>two &amp; three');
  });

  it('keeps one blank line of a run', () => {
    expect(quoteMrkdwn('a\n\n\n\nb', 3000)).toBe('>a\n>\n>b');
  });

  it('cuts a comment too long for the block at a word, ending in an ellipsis', () => {
    const quoted = quoteMrkdwn(`${'word '.repeat(1000)}end`, 300);
    expect(quoted.length).toBeLessThanOrEqual(300);
    expect(quoted.startsWith('>word word')).toBe(true);
    expect(quoted.endsWith('word…')).toBe(true);
  });

  it('fits a comment of many short lines, whose quote marks add up', () => {
    const quoted = quoteMrkdwn('a\n'.repeat(400), 300);
    expect(quoted.length).toBeLessThanOrEqual(300);
    expect(quoted.split('\n').every((line) => line.startsWith('>'))).toBe(true);
  });
});
