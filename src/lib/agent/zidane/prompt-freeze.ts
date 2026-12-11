import { createHash } from 'node:crypto';
import type { FrozenPromptSections } from 'zidane';

/**
 * Prompt freeze: a session's runs send the system prompt its first run sent,
 * byte for byte, so every later request reads the conversation from the prompt
 * cache. Without it, a change in the per-run sections (the dashboard after an
 * edit, a new participant) rewrites the system prompt and the next request
 * reads the whole conversation again at full price.
 *
 * What changed since the snapshot goes in the user turn instead
 * (\`contextUpdateText\`), next to session memory. zidane can also send it as
 * a mid-conversation system message, but production runs on the Bedrock
 * gateway, which does not take that request shape; the user turn is the same
 * request on both providers.
 *
 * The snapshot is dropped and captured again when the mode prompt itself
 * changes (a deploy) or when a section zidane appends changes.
 */

/** A per-run section of the system prompt, after the mode prompt. */
export interface PromptSection {
  /** Stable id, used to compare runs. */
  kind: string;
  /** Heading the model sees when the section changed. */
  label: string;
  /** Empty when the section does not apply to this run. */
  text: string;
}

/** What a run's system prompt is built from. */
export interface PromptComposition {
  /** The mode prompt, including the codemode section when it applies. */
  base: string;
  sections: PromptSection[];
}

export interface PromptSnapshot {
  system: string;
  digests: Record<string, string>;
}

const BASE_KEY = 'base';
const SECTION_PREFIX = 'section:';
const SDK_PREFIX = 'sdk:';
const SDK_SECTION_KINDS = ['skills', 'tools', 'mcp'] as const;

export function digest(text: string): string {
  return createHash('sha256').update(text).digest('hex').slice(0, 16);
}

/** Digest of everything the prompt was built from. Empty sections are left out. */
export function snapshotDigests(
  composition: PromptComposition,
  sdkSections: FrozenPromptSections,
): Record<string, string> {
  const digests: Record<string, string> = { [BASE_KEY]: digest(composition.base) };
  for (const section of composition.sections) {
    const text = section.text.trim();
    if (text) digests[SECTION_PREFIX + section.kind] = digest(text);
  }
  for (const kind of SDK_SECTION_KINDS) {
    const text = sdkSections[kind];
    if (text) digests[SDK_PREFIX + kind] = digest(text);
  }
  return digests;
}

/**
 * The snapshot when this run can send it: same mode prompt. A run that cannot
 * captures a new one.
 */
export function reusableSnapshot(
  snapshot: PromptSnapshot | undefined,
  composition: PromptComposition,
): PromptSnapshot | undefined {
  return snapshot && snapshot.digests[BASE_KEY] === digest(composition.base) ? snapshot : undefined;
}

/** The frozen text, or `undefined` (send the fresh prompt) when a section zidane appended changed. */
export function frozenSystemFor(
  snapshot: PromptSnapshot,
  sdkSections: FrozenPromptSections,
): string | undefined {
  for (const kind of SDK_SECTION_KINDS) {
    const text = sdkSections[kind];
    if ((text ? digest(text) : undefined) !== snapshot.digests[SDK_PREFIX + kind]) return undefined;
  }
  return snapshot.system;
}

/**
 * The per-run sections that differ from the snapshot, as text for the user
 * turn; empty when none do. Always compared with the snapshot, not with the
 * previous run: history is rebuilt from saved messages, which do not keep
 * earlier updates, so each run restates every section that changed.
 */
export function contextUpdateText(snapshot: PromptSnapshot, composition: PromptComposition): string {
  const parts: string[] = [];
  for (const section of composition.sections) {
    const text = section.text.trim();
    const was = snapshot.digests[SECTION_PREFIX + section.kind];
    if (text && digest(text) !== was) {
      parts.push(`## ${section.label}\n\n${text}`);
    } else if (!text && was) {
      parts.push(`## ${section.label}\n\nNo longer applies.`);
    }
  }
  if (parts.length === 0) return '';
  return [
    'The system prompt shows the sections below as they were when this conversation started. They have changed since; use these versions instead.',
    ...parts,
  ].join('\n\n');
}
