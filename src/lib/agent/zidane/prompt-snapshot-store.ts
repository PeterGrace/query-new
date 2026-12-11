import { and, eq } from 'drizzle-orm';
import { db } from '@/lib/db';
import { sessionPromptSnapshots } from '@/lib/db/schema';
import type { PromptSnapshot } from './prompt-freeze';

export async function loadPromptSnapshot(sessionId: string, key: string): Promise<PromptSnapshot | undefined> {
  const [row] = await db
    .select({ system: sessionPromptSnapshots.system, digests: sessionPromptSnapshots.digests })
    .from(sessionPromptSnapshots)
    .where(and(eq(sessionPromptSnapshots.sessionId, sessionId), eq(sessionPromptSnapshots.key, key)));
  return row;
}

/** Replaces the snapshot for `key`: a recapture means the old one is stale. */
export async function savePromptSnapshot(sessionId: string, key: string, snapshot: PromptSnapshot): Promise<void> {
  await db
    .insert(sessionPromptSnapshots)
    .values({ sessionId, key, ...snapshot })
    .onConflictDoUpdate({
      target: [sessionPromptSnapshots.sessionId, sessionPromptSnapshots.key],
      set: { ...snapshot, createdAt: new Date() },
    });
}
