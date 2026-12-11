// A CSS value the root layout writes into a <style> element: the branding font,
// theme values and chart palette. The org-config schema rejects anything else
// on import, and brandingStyleSheet (./branding.ts) re-checks before writing,
// through these same functions so the two can't drift.
//
// Pure: client components import it through ./branding.

/** Characters that could end the declaration, the rule or the element, or start an escape. */
export const CSS_VALUE_UNSAFE_CHARS = /[;{}<>\\\r\n\f]/;

export function hasCssComment(value: string): boolean {
  return value.includes('/*') || value.includes('*/');
}

/** Whether every quote in `value` is closed (backslash escapes are rejected separately). */
export function hasBalancedQuotes(value: string): boolean {
  let open: string | null = null;
  for (const ch of value) {
    if (open) {
      if (ch === open) open = null;
    } else if (ch === '"' || ch === "'") {
      open = ch;
    }
  }
  return open === null;
}

/**
 * Whether every ( and [ outside quotes is closed, in order. An unclosed one
 * (`var(`) makes the CSS parser swallow the rest of the <style> element.
 */
export function hasBalancedBrackets(value: string): boolean {
  const closers: string[] = [];
  let quote: string | null = null;
  for (const ch of value) {
    if (quote) {
      if (ch === quote) quote = null;
    } else if (ch === '"' || ch === "'") {
      quote = ch;
    } else if (ch === '(' || ch === '[') {
      closers.push(ch === '(' ? ')' : ']');
    } else if ((ch === ')' || ch === ']') && closers.pop() !== ch) {
      return false;
    }
  }
  return closers.length === 0;
}

/** url(), image-set() and @import make every page load whatever the value points at. */
export function loadsExternalResource(value: string): boolean {
  return /(?:^|[^a-z0-9-])(?:url|image-set|-webkit-image-set|src)\s*\(/i.test(value) || /@import/i.test(value);
}

export function isSafeCssValue(value: string): boolean {
  return (
    value.trim() !== '' &&
    !CSS_VALUE_UNSAFE_CHARS.test(value) &&
    !hasCssComment(value) &&
    hasBalancedQuotes(value) &&
    hasBalancedBrackets(value) &&
    !loadsExternalResource(value)
  );
}
