import { randomUUID } from 'node:crypto';
import { toArtifactColumns, type ArtifactQuery, type RunArtifact } from '@/lib/artifacts/sql';
import type { ChartConfig } from '@/types';
import type { StoryBlock } from '@/lib/story/types';

type ReplyRow = { id: string; sessionId: string; role: string; content: string; metadata: Record<string, unknown> | null };
type ArtifactRow = ReturnType<typeof toArtifactColumns> & { id: string; sessionId: string; messageId: string };

/**
 * What a run saves when it ends: its reply and the charts it made. Their ids
 * are chosen when the run starts, so plan steps (and the client, through the
 * `chart` and `done` events) can refer to them while the run is still going.
 * It also keeps track of which were saved, so a run that ends early (failed,
 * cancelled, no answer, or a save that broke partway) can drop the plan's
 * links to the rest.
 */
export function createRunOutputs(newId: () => string = randomUUID) {
  const replyMessageId = newId();
  const artifacts: Array<RunArtifact & { id: string }> = [];
  let replySaved = false;
  const savedArtifacts = new Set<string>();
  return {
    replyMessageId,
    artifacts,
    artifactIds: (): string[] => artifacts.map((a) => a.id),
    /** Records a chart; returns the `chart` event for it, carrying its id. */
    addChart(chart: ChartConfig, query: ArtifactQuery | null) {
      const artifactId = newId();
      artifacts.push({ id: artifactId, type: 'chart', data: chart, query });
      return { type: 'chart' as const, chart, artifactId };
    },
    /** Records a story block; returns the `block` event for it, carrying its id. */
    addBlock(block: StoryBlock) {
      const artifactId = newId();
      artifacts.push({ id: artifactId, type: 'block', data: block, query: null });
      return { type: 'block' as const, block, artifactId };
    },
    /** Saves the reply, then its charts under it, through `write`. Returns the reply's id. */
    async save(
      sessionId: string,
      content: string,
      metadata: Record<string, unknown> | null,
      write: { reply: (row: ReplyRow) => Promise<unknown>; artifact: (row: ArtifactRow) => Promise<unknown> },
    ): Promise<string> {
      await write.reply({ id: replyMessageId, sessionId, role: 'assistant', content, metadata });
      replySaved = true;
      for (const a of artifacts) {
        await write.artifact({ id: a.id, sessionId, messageId: replyMessageId, ...toArtifactColumns(a) });
        savedArtifacts.add(a.id);
      }
      return replyMessageId;
    },
    /** The reply (if unsaved) and charts that were never saved; null when everything was. */
    unsavedLinks(): { messageId?: string; artifactIds: string[] } | null {
      const artifactIds = artifacts.map((a) => a.id).filter((id) => !savedArtifacts.has(id));
      if (replySaved && artifactIds.length === 0) return null;
      return { ...(!replySaved && { messageId: replyMessageId }), artifactIds };
    },
  };
}
