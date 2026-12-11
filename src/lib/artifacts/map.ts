import type { artifacts } from '@/lib/db/schema';

/** An artifact row in the snake_case shape the frontend reads (Artifact in @/types). */
export function mapArtifact(row: typeof artifacts.$inferSelect) {
  return {
    id: row.id,
    session_id: row.sessionId,
    message_id: row.messageId,
    type: row.type,
    title: row.title,
    data: row.data,
    query: row.query,
    query_params: row.queryParams,
    connection_id: row.connectionId,
    created_at: row.createdAt,
  };
}
