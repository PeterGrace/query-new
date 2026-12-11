// The org's own knowledge.md (admins edit it in Settings), rendered as one
// section shared verbatim by the chat and dashboard prompts. It is free text
// from the org config, so it is the prompt's injection surface: only admins
// can save it, and its size is capped (KNOWLEDGE_MAX_CHARS) on save and here.

import { KNOWLEDGE_MAX_CHARS } from '@/lib/org-config/schema';
import type { PromptConfig } from './types';

// Notes for whoever edits the file (a pack's header, say), not for the model.
const HTML_COMMENT = /<!--[\s\S]*?-->/g;

/** `## Organization knowledge` with the org's knowledge.md; left out when it has none. */
export function orgKnowledgeSection(cfg: PromptConfig): string {
  // Saving already rejects anything longer; a config that skipped that check
  // must still not blow up every prompt.
  const text = (cfg?.knowledge ?? '').slice(0, KNOWLEDGE_MAX_CHARS).replace(HTML_COMMENT, '').trim();
  return text ? `## Organization knowledge\n\n${text}` : '';
}
