import { sql } from 'drizzle-orm';
import { dashboards } from '@/lib/db/schema';

/**
 * Whether GET /api/dashboards/[id]/thumbnail can serve the dashboard's card
 * image. Lists select this instead of the image itself (up to 250KB a card).
 */
export const dashboardHasThumbnailSql = sql<boolean>`COALESCE(${dashboards.thumbnail} ~ '^data:image/(jpeg|png);base64,', false)`;

/** The card image's URL for a list, versioned by the dashboard's last update. */
export function dashboardThumbnailUrl(id: string, updatedAt: Date | null): string {
  return `/api/dashboards/${id}/thumbnail?v=${encodeURIComponent(updatedAt?.toISOString() ?? '')}`;
}
