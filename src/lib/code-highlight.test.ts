import { describe, expect, it } from 'vitest';
import { highlightCode, languageForPath } from './code-highlight';

describe('code highlighting', () => {
  it('picks languages from paths', () => {
    expect(languageForPath('src/App.tsx')).toBe('typescript');
    expect(languageForPath('src/index.css')).toBe('css');
    expect(languageForPath('package.json')).toBe('json');
    expect(languageForPath('README.md')).toBe('plaintext');
  });

  it('marks up tokens and escapes html', () => {
    const html = highlightCode("const a = '<b>';", 'typescript');
    expect(html).toContain('hljs-keyword');
    expect(html).toContain('hljs-string');
    expect(html).not.toContain('<b>');
  });

  it('handles JSX and partial code without throwing', () => {
    expect(highlightCode('return <Card title="x">{rows.map((r) =>', 'typescript')).toContain('hljs');
    expect(highlightCode('<script>', 'plaintext')).toBe('&lt;script&gt;');
  });
});
