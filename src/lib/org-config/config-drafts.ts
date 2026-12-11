import type { OrgConfigFileName } from './diff';

// Browser-only: unsaved edits from Settings → Admin → Config files, kept in
// localStorage per org, admin, file and the version the edit started from
// (per admin: a shared browser mustn't offer one admin's draft to another), so a
// reload or a closed tab doesn't lose them. The base text is kept with the
// draft: the review diff and a later save need it, and the stored version may
// have moved on by the time the draft is restored.

export interface ConfigFileDraft {
  file: OrgConfigFileName;
  baseVersion: number;
  baseContent: string;
  content: string;
  /** ms since the epoch. */
  savedAt: number;
}

const PREFIX = 'query-new:config-file-draft';

/** Whose drafts: the org and the signed-in admin's profile id. */
export interface DraftOwner {
  orgId: string;
  userId: string;
}

function prefix({ orgId, userId }: DraftOwner, file: OrgConfigFileName): string {
  return `${PREFIX}:${orgId}:${userId}:${file}:`;
}

function storage(): Storage | null {
  try {
    return typeof window === 'undefined' ? null : window.localStorage;
  } catch {
    // Storage disabled (privacy settings): drafts just aren't kept.
    return null;
  }
}

export function saveConfigDraft(owner: DraftOwner, draft: ConfigFileDraft): void {
  const store = storage();
  if (!store) return;
  try {
    store.setItem(`${prefix(owner, draft.file)}${draft.baseVersion}`, JSON.stringify(draft));
  } catch {
    // Over quota: the draft isn't kept; the edit itself is unaffected.
  }
}

function keysFor(store: Storage, owner: DraftOwner, file: OrgConfigFileName): string[] {
  const start = prefix(owner, file);
  const keys: string[] = [];
  for (let i = 0; i < store.length; i++) {
    const key = store.key(i);
    if (key?.startsWith(start)) keys.push(key);
  }
  return keys;
}

/** The org's newest draft of `file`, whatever version it started from; null with none. */
export function loadConfigDraft(owner: DraftOwner, file: OrgConfigFileName): ConfigFileDraft | null {
  const store = storage();
  if (!store) return null;
  let newest: ConfigFileDraft | null = null;
  for (const key of keysFor(store, owner, file)) {
    try {
      const draft = JSON.parse(store.getItem(key) ?? '') as ConfigFileDraft;
      if (typeof draft.content !== 'string' || typeof draft.baseContent !== 'string' || typeof draft.baseVersion !== 'number') continue;
      if (!newest || draft.savedAt > newest.savedAt) newest = draft;
    } catch {
      // Not ours, or damaged: skipped.
    }
  }
  return newest;
}

/** Forgets the draft of `file` made on `baseVersion`: its edit was undone back to the base. */
export function clearConfigDraft(owner: DraftOwner, file: OrgConfigFileName, baseVersion: number): void {
  storage()?.removeItem(`${prefix(owner, file)}${baseVersion}`);
}

/** Forgets every draft of the org's `file`: after it is saved or discarded. */
export function clearConfigDrafts(owner: DraftOwner, file: OrgConfigFileName): void {
  const store = storage();
  if (!store) return;
  for (const key of keysFor(store, owner, file)) store.removeItem(key);
}
