import { eq } from 'drizzle-orm';
import { db } from '@/lib/db';
import { profiles } from '@/lib/db/schema';
import type { ListParams } from '@/lib/keyset';
import { CONNECTION_ID_PATTERN } from '@/lib/org-config/connections-schema';
import { QUERY_LOG_PURPOSES, type WarehouseQueryFilters } from '@/lib/warehouse/query-log';

/**
 * Query history's filters from a list or export query string: purpose,
 * connection (an id; one the org doesn't have just matches nothing), user
 * (email, looked up to a profile id) and the parsed from / to. `noMatch`
 * when the email has no profile: no row can match.
 */
export async function queryHistoryFilters(
  params: URLSearchParams,
  page: Pick<ListParams, 'from' | 'to'>,
): Promise<{ filters: WarehouseQueryFilters; userEmail?: string; noMatch: boolean } | { error: string }> {
  const purpose = params.get('purpose') || undefined;
  if (purpose && !(QUERY_LOG_PURPOSES as readonly string[]).includes(purpose)) return { error: 'Unknown purpose' };
  const connectionId = params.get('connection') || undefined;
  if (connectionId && !CONNECTION_ID_PATTERN.test(connectionId)) return { error: 'Invalid connection' };

  let userId: string | undefined;
  const userEmail = params.get('user')?.trim().toLowerCase() || undefined;
  if (userEmail) {
    const [profile] = await db.select({ id: profiles.id }).from(profiles).where(eq(profiles.email, userEmail));
    if (!profile) return { filters: { purpose, connectionId, from: page.from, to: page.to }, userEmail, noMatch: true };
    userId = profile.id;
  }
  return { filters: { userId, purpose, connectionId, from: page.from, to: page.to }, userEmail, noMatch: false };
}
