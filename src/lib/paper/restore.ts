import * as Y from 'yjs';
import type { paperVersions } from '@/lib/db/schema';
import { withPaperLocked } from './sync';
import { docFromUpdate, docToJSON, fragmentOf, insertBlocks } from './ydoc';
import type { PMNode } from './types';

/**
 * Replaces the paper's content with a version's, as one edit everyone with it
 * open receives. The content it replaces is saved as a version, then the
 * result as a 'restore' version.
 */
export async function restoreVersion(input: {
  paperId: string;
  orgId: string;
  userId: string;
  version: typeof paperVersions.$inferSelect;
}): Promise<void> {
  const content = input.version.content as unknown as PMNode;
  // One restore at a time per paper, with appends held off from the read to
  // the insert: two at once would each replace the content they read, and Yjs
  // would merge both replacements into the paper.
  await withPaperLocked(input.paperId, input.orgId, async (paper) => {
    const doc = docFromUpdate(paper.state.update);
    // What it replaces goes into history too: edits since the last automatic
    // version would otherwise be in no version, and compaction then drops them.
    const replaced = docToJSON(doc);
    const before = Y.encodeStateVector(doc);
    doc.transact(() => {
      const fragment = fragmentOf(doc);
      fragment.delete(0, fragment.length);
      insertBlocks(doc, content.content ?? [{ type: 'paragraph' }], 0);
    });
    const diff = Y.encodeStateAsUpdate(doc, before);
    // An update with no structs or deletions is 2 bytes: nothing changed.
    // Sized by the result: the diff carries the version's whole content, but
    // also deletes what it replaces, so near the cap a smaller version fits.
    if (diff.length > 2) await paper.append({ update: diff, clientId: `restore:${crypto.randomUUID()}`, userId: input.userId, resultBytes: Y.encodeStateAsUpdate(doc).length });
    await paper.saveVersion({
      authorKind: 'user',
      authorUserId: input.userId,
      label: `Before restoring version ${input.version.versionNumber}`,
      content: replaced,
    });
    await paper.saveVersion({
      authorKind: 'restore',
      authorUserId: input.userId,
      label: `Restored version ${input.version.versionNumber}`,
      content: docToJSON(doc),
    });
  });
}
