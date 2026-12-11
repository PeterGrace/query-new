import type { AuditEventFilters } from '@/lib/audit';
import type { ListParams } from '@/lib/keyset';

/** The audit log's filters from a list or export query string: actor (email, any case), action, and the parsed from / to. */
export function auditEventFilters(params: URLSearchParams, page: Pick<ListParams, 'from' | 'to'>): AuditEventFilters {
  const actorEmail = params.get('actor')?.trim().toLowerCase() || undefined;
  const action = params.get('action')?.trim() || undefined;
  return { actorEmail, action, from: page.from, to: page.to };
}
