/**
 * Join prompt sections. A section that does not apply to the org config
 * renders as '' and is left out, with no blank gap where it would have been.
 */
export function joinSections(sections: string[]): string {
  return sections.filter((s) => s !== '').join('\n\n');
}

/** `text` when `on`, else '' (left out by joinSections). */
export function when(on: boolean, text: string | (() => string)): string {
  if (!on) return '';
  return typeof text === 'string' ? text : text();
}
