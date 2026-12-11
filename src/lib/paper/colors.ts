// A collaborator's colour, the same for them on every screen: their cursor,
// selection and avatar ring. Picked from a palette readable on light and dark.

const PALETTE = ['#2563eb', '#db2777', '#16a34a', '#ea580c', '#7c3aed', '#0891b2', '#ca8a04', '#dc2626', '#4f46e5', '#059669'];

/** The assistant's own colour (its suggestions and its cursor). */
export const AGENT_COLOR = '#8b5cf6';

export function colorOf(id: string): string {
  let hash = 0;
  for (let i = 0; i < id.length; i++) hash = (hash * 31 + id.charCodeAt(i)) | 0;
  return PALETTE[Math.abs(hash) % PALETTE.length];
}

export function initialsOf(nameOrEmail: string): string {
  const name = nameOrEmail.split('@')[0];
  const parts = name.split(/[._\s-]+/).filter(Boolean);
  return ((parts[0]?.[0] ?? '') + (parts[1]?.[0] ?? '')).toUpperCase() || '?';
}
