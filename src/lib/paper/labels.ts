import { and, eq, inArray } from 'drizzle-orm';
import { db } from '@/lib/db';
import { paperLabels } from '@/lib/db/schema';
import { findLabelByName, getPaperLabels, normalizeLabelName } from '@/lib/labels/queries';
import { findOrCreateLabel } from '@/lib/labels/attach';
import { MAX_LABELS_PER_TARGET } from '@/lib/labels/limits';
import type { Label } from '@/types';

// Labels on a paper for the agent and MCP tools, by name. The web app attaches
// one at a time through /api/papers/[id]/labels. Callers check edit access.

/**
 * Makes `names` the paper's labels: each is found in the org case-insensitively
 * or created, and labels not named are detached. An empty list clears them.
 */
export async function setPaperLabelsByName(
  paperId: string,
  names: string[],
  user: { id: string; email: string },
  orgId: string,
): Promise<{ labels: Label[] } | { error: string }> {
  // Keyed as the label's own name check normalises it, so "Q3  board" and "q3 board" count once.
  const unique = [...new Map(names.map((n) => [normalizedKey(n), n])).values()];
  if (unique.length > MAX_LABELS_PER_TARGET) return { error: `A paper can have at most ${MAX_LABELS_PER_TARGET} labels.` };
  const ids = new Set<string>();
  for (const name of unique) {
    const found = await findOrCreateLabel({ name }, user, orgId);
    if ('error' in found) return { error: `Label "${name}": ${found.error}` };
    ids.add(found.label.id);
  }
  await db.transaction(async (tx) => {
    const current = await tx.select({ labelId: paperLabels.labelId }).from(paperLabels).where(eq(paperLabels.paperId, paperId));
    const drop = current.map((r) => r.labelId).filter((id) => !ids.has(id));
    if (drop.length) await tx.delete(paperLabels).where(and(eq(paperLabels.paperId, paperId), inArray(paperLabels.labelId, drop)));
    if (ids.size) {
      await tx
        .insert(paperLabels)
        .values([...ids].map((labelId) => ({ paperId, labelId, createdBy: user.id })))
        .onConflictDoNothing();
    }
  });
  return { labels: await getPaperLabels(paperId) };
}

function normalizedKey(name: string): string {
  const n = normalizeLabelName(name);
  return ('name' in n ? n.name : name.trim()).toLowerCase();
}

/**
 * The ids of the org's labels named `names`, each once (paperHasAllLabels
 * counts distinct labels); an unknown name is an error, so a filter never
 * silently widens.
 */
export async function labelIdsByName(names: string[], orgId: string): Promise<{ ids: string[] } | { error: string }> {
  const ids = new Set<string>();
  for (const name of names) {
    const n = normalizeLabelName(name);
    const label = 'name' in n ? await findLabelByName(n.name, orgId) : null;
    if (!label) return { error: `No label named "${name}".` };
    ids.add(label.id);
  }
  return { ids: [...ids] };
}
