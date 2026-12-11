import type { DeckVisibility } from './types';

export type DeckRole = 'owner' | 'editor' | 'viewer' | 'none';

export interface DeckAccessInputs {
  ownerId: string;
  visibility: DeckVisibility;
  shareRole: 'viewer' | 'editor' | null;
  userId: string | null;
}

const RANK: Record<DeckRole, number> = { none: 0, viewer: 1, editor: 2, owner: 3 };
const maxRole = (a: DeckRole, b: DeckRole): DeckRole => (RANK[a] >= RANK[b] ? a : b);

export function decideDeckAccess(i: DeckAccessInputs): DeckRole {
  if (i.userId && i.userId === i.ownerId) return 'owner';
  const floor: DeckRole = i.visibility === 'org' && i.userId ? 'viewer' : 'none';
  const share: DeckRole = i.shareRole ?? 'none';
  return maxRole(share, floor);
}

export const canView = (r: DeckRole) => RANK[r] >= RANK.viewer;
export const canEdit = (r: DeckRole) => RANK[r] >= RANK.editor;
export const canManage = (r: DeckRole) => r === 'owner';
