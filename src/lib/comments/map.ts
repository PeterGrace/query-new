import type { artifactComments } from '@/lib/db/schema';

/** A comment row as the comments API returns it. */
export function mapComment(row: typeof artifactComments.$inferSelect) {
  return {
    id: row.id,
    artifact_id: row.artifactId,
    message_id: row.messageId,
    user_id: row.userId,
    parent_id: row.parentId,
    content: row.content,
    resolved_at: row.resolvedAt,
    resolved_by: row.resolvedBy,
    created_at: row.createdAt,
    updated_at: row.updatedAt,
  };
}
