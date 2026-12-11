import { and, eq, inArray } from 'drizzle-orm';
import { db } from '@/lib/db';
import { paperAssets } from '@/lib/db/schema';
import { assetIdsIn } from './service';
import { readPaperJSON } from './sync';

// The figures a paper run's execute_python saved (connectors/python.ts): every
// open figure is saved, placed or not, and redrawn charts would otherwise pile
// up toward the paper's 100 MB image limit, after which people's own uploads
// are refused. Per run in this process (the run executes here, tools included).
const figuresByRun = new Map<string, Map<string, Set<string>>>();

export function rememberRunFigure(runId: string, paperId: string, assetId: string): void {
  const byPaper = figuresByRun.get(runId) ?? new Map<string, Set<string>>();
  byPaper.set(paperId, (byPaper.get(paperId) ?? new Set<string>()).add(assetId));
  // Most recent last: past 500 runs (some never end here, e.g. a crashed one), the oldest goes.
  figuresByRun.delete(runId);
  figuresByRun.set(runId, byPaper);
  if (figuresByRun.size > 500) figuresByRun.delete(figuresByRun.keys().next().value!);
}

/**
 * At the end of a run: deletes the figures it saved that the paper doesn't
 * hold, a pending suggestion included. A figure placed later would need the
 * run that drew it; the next run can draw it again.
 */
export async function dropUnplacedFigures(runId: string, orgId: string): Promise<void> {
  const byPaper = figuresByRun.get(runId);
  figuresByRun.delete(runId);
  if (!byPaper) return;
  for (const [paperId, saved] of byPaper) {
    const json = await readPaperJSON(paperId, orgId);
    if (!json) continue;
    const placed = assetIdsIn(json.content);
    const unplaced = [...saved].filter((id) => !placed.has(id));
    if (unplaced.length === 0) continue;
    await db
      .delete(paperAssets)
      .where(and(eq(paperAssets.paperId, paperId), eq(paperAssets.orgId, orgId), eq(paperAssets.source, 'agent'), inArray(paperAssets.id, unplaced)));
  }
}
