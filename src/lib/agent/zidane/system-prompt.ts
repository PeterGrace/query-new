import { appendDynamicSection } from 'zidane/prompt';

/**
 * Join a mode's fixed prompt with the text that varies per run (dashboard
 * state, certification brief, open workflow, participants). The fixed part goes
 * before zidane's cache boundary, so it stays cached across runs, dashboards and
 * sessions; without the boundary the whole string is one cache block and any
 * change to the varying text writes all of it again. The model reads the same
 * text as a plain `\n\n` join.
 */
export function composeSystemPrompt(staticPrompt: string, dynamicSections: string[]): string {
  return dynamicSections.reduce((system, section) => appendDynamicSection(system, section.trim()), staticPrompt);
}
