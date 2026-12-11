import hljs from 'highlight.js/lib/core';
import typescript from 'highlight.js/lib/languages/typescript';
import javascript from 'highlight.js/lib/languages/javascript';
import css from 'highlight.js/lib/languages/css';
import json from 'highlight.js/lib/languages/json';
import xml from 'highlight.js/lib/languages/xml';
import sql from 'highlight.js/lib/languages/sql';

// Core + only the languages the workbench shows, to keep the bundle small.
hljs.registerLanguage('typescript', typescript);
hljs.registerLanguage('javascript', javascript);
hljs.registerLanguage('css', css);
hljs.registerLanguage('json', json);
hljs.registerLanguage('xml', xml);
hljs.registerLanguage('sql', sql);

export type CodeLanguage = 'typescript' | 'javascript' | 'css' | 'json' | 'xml' | 'sql' | 'plaintext';

export function languageForPath(path: string): CodeLanguage {
  if (/\.tsx?$/.test(path)) return 'typescript';
  if (/\.(jsx?|mjs|cjs)$/.test(path)) return 'javascript';
  if (/\.css$/.test(path)) return 'css';
  if (/\.json$/.test(path)) return 'json';
  if (/\.(html|svg|xml)$/.test(path)) return 'xml';
  if (/\.sql$/.test(path)) return 'sql';
  return 'plaintext';
}

function escapeHtml(s: string): string {
  return s.replace(/&/g, '&amp;').replace(/</g, '&lt;').replace(/>/g, '&gt;');
}

/**
 * Highlighted HTML for `code` (render inside an element with the `qn-code`
 * class, see globals.css). Tolerates partial code — the build card highlights
 * files mid-typing.
 */
export function highlightCode(code: string, language: CodeLanguage): string {
  if (language === 'plaintext') return escapeHtml(code);
  try {
    return hljs.highlight(code, { language, ignoreIllegals: true }).value;
  } catch {
    return escapeHtml(code);
  }
}
