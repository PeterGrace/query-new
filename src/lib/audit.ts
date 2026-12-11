import { and, desc, eq, gte, inArray, lt, sql, type SQL } from 'drizzle-orm';
import { db } from '@/lib/db';
import { runWithOrg } from '@/lib/db/org-context';
import { auditEvents, profiles } from '@/lib/db/schema';
import { cursorTimestamp, decodeCursor, encodeCursor, type Page } from '@/lib/keyset';

export interface AuditEvent {
  orgId: string;
  actorEmail: string;
  action: string;
  target?: string | null;
  metadata?: Record<string, unknown> | null;
}

/** Writes one audit row. Throws on failure — callers decide whether that blocks the action. */
export async function recordAuditEvent(event: AuditEvent): Promise<void> {
  await recordAuditEvents([event]);
}

/**
 * For an action that already succeeded: records it, and on failure logs the
 * error instead of throwing, so a lost audit row can't turn a done change into
 * an error response. Only the Postgres code is logged: drizzle's message quotes
 * the INSERT's params.
 */
export async function recordAuditEventBestEffort(event: AuditEvent): Promise<void> {
  try {
    await recordAuditEvents([event]);
  } catch (err) {
    const cause = err instanceof Error ? (err.cause as { code?: unknown } | undefined) : undefined;
    const code = typeof cause?.code === 'string' ? cause.code : err instanceof Error ? err.name : 'unknown';
    console.error(`[audit] failed to record ${event.action}: ${code}`);
  }
}

/**
 * recordAuditEventBestEffort for a getAuthenticatedUser() user. While an admin
 * impersonates, the actor is the admin (realEmail) and metadata.actingAs the
 * user they acted as: the row must say who really did it.
 */
export async function recordUserAuditEvent(
  user: { email: string; realEmail?: string },
  event: Omit<AuditEvent, 'actorEmail'>,
): Promise<void> {
  await recordAuditEventBestEffort(userAuditEvent(user, event));
}

/**
 * recordUserAuditEvent's row, written with `q` (the caller's transaction), so
 * it commits or rolls back with the change it records. Throws on failure.
 */
export async function insertUserAuditEvent(
  q: Pick<typeof db, 'insert'>,
  user: { email: string; realEmail?: string },
  event: Omit<AuditEvent, 'actorEmail'>,
): Promise<void> {
  await insertAuditEvents(q, [userAuditEvent(user, event)]);
}

/** Whom an agent run acts as, and the admin who started it while impersonating them (runs.acting_user_id). */
export interface RunAuditActor {
  userId: string;
  actingUserId?: string | null;
}

/**
 * recordUserAuditEvent for an action an agent run's tool took: the actor is
 * the admin who started the run while impersonating, metadata.actingAs the
 * run's user, as for their web requests. Best-effort like it, the email
 * lookup included: an id whose email can't be read is recorded as the id.
 */
export async function recordRunAuditEvent(run: RunAuditActor, event: Omit<AuditEvent, 'actorEmail'>): Promise<void> {
  await recordAuditEventBestEffort(userAuditEvent(await runAuditUser(run), event));
}

async function runAuditUser({ userId, actingUserId }: RunAuditActor): Promise<{ email: string; realEmail?: string }> {
  const realUserId = actingUserId && actingUserId !== userId ? actingUserId : undefined;
  const emails = new Map<string, string>();
  try {
    const ids = realUserId ? [userId, realUserId] : [userId];
    const rows = await db.select({ id: profiles.id, email: profiles.email }).from(profiles).where(inArray(profiles.id, ids));
    for (const row of rows) if (row.email) emails.set(row.id, row.email);
  } catch (err) {
    const cause = err instanceof Error ? (err.cause as { code?: unknown } | undefined) : undefined;
    console.error(`[audit] failed to read a run's actor emails: ${typeof cause?.code === 'string' ? cause.code : err instanceof Error ? err.name : 'unknown'}`);
  }
  const email = emails.get(userId) ?? userId;
  return realUserId ? { email, realEmail: emails.get(realUserId) ?? realUserId } : { email };
}

function userAuditEvent(user: { email: string; realEmail?: string }, event: Omit<AuditEvent, 'actorEmail'>): AuditEvent {
  const actingAs = user.realEmail ? { actingAs: user.email } : {};
  const metadata = event.metadata || user.realEmail ? { ...event.metadata, ...actingAs } : null;
  return { ...event, actorEmail: user.realEmail ?? user.email, metadata };
}

/** Writes the rows in one INSERT, so either all of them are recorded or none. Throws on failure. */
export async function recordAuditEvents(events: AuditEvent[]): Promise<void> {
  await insertAuditEvents(db, events);
}

/**
 * recordAuditEvents for rows of several orgs: each org's rows are written in
 * that org (DB_RLS), all in one transaction. The scope is taken from the rows,
 * so only for orgs the caller has verified itself (an impersonation token's).
 */
export async function recordAuditEventsInTheirOrgs(events: AuditEvent[]): Promise<void> {
  const orgIds = [...new Set(events.map((event) => event.orgId))];
  await db.transaction(async (tx) => {
    for (const orgId of orgIds) {
      await runWithOrg(orgId, () => insertAuditEvents(tx, events.filter((event) => event.orgId === orgId)));
    }
  });
}

/** Writes the rows with `q`, e.g. inside the caller's own transaction. Throws on failure. */
export async function insertAuditEvents(q: Pick<typeof db, 'insert'>, events: AuditEvent[]): Promise<void> {
  if (events.length === 0) return;
  await q.insert(auditEvents).values(
    events.map((event) => ({
      orgId: event.orgId,
      actorEmail: event.actorEmail,
      action: event.action,
      target: event.target ?? null,
      metadata: event.metadata ?? null,
    })),
  );
}

export interface AuditEventFilters {
  actorEmail?: string;
  action?: string;
  from?: Date;
  /** Exclusive. */
  to?: Date;
}

export interface AuditEventRow {
  id: string;
  createdAt: string;
  actorEmail: string;
  action: string;
  target: string | null;
  metadata: Record<string, unknown> | null;
}

/** `orgId`'s audit events, newest first, `limit` per page from `cursor` (a previous page's nextCursor). */
export async function listAuditEvents(
  orgId: string,
  filters: AuditEventFilters,
  { limit, cursor }: { limit: number; cursor?: string | null },
): Promise<Page<AuditEventRow>> {
  const t = auditEvents;
  const after = cursor ? decodeCursor(cursor) : null;
  const where: SQL[] = [];
  if (filters.actorEmail) where.push(eq(t.actorEmail, filters.actorEmail));
  if (filters.action) where.push(eq(t.action, filters.action));
  if (filters.from) where.push(gte(t.createdAt, filters.from));
  if (filters.to) where.push(lt(t.createdAt, filters.to));
  if (after) where.push(sql`(${t.createdAt}, ${t.id}) < (${after.createdAt}::timestamptz, ${after.id}::uuid)`);

  const rows = await db
    .select({
      id: t.id,
      cursorAt: cursorTimestamp(t.createdAt),
      createdAt: t.createdAt,
      actorEmail: t.actorEmail,
      action: t.action,
      target: t.target,
      metadata: t.metadata,
    })
    .from(auditEvents)
    .where(and(eq(auditEvents.orgId, orgId), ...where))
    .orderBy(desc(t.createdAt), desc(t.id))
    .limit(limit + 1);

  const page = rows.slice(0, limit);
  const last = page.at(-1);
  return {
    items: page.map(({ cursorAt: _cursorAt, createdAt, ...row }) => ({ ...row, createdAt: createdAt.toISOString(), metadata: row.metadata ?? null })),
    nextCursor: rows.length > limit && last ? encodeCursor({ createdAt: last.cursorAt, id: last.id }) : null,
  };
}
