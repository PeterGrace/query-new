import { db } from '@/lib/db';
import {
  labels,
  profiles,
  sessionLabels,
  dashboardLabels,
  paperLabels,
  sessions,
  dashboards,
  papers,
} from '@/lib/db/schema';
import { and, eq, inArray, sql, SQL } from 'drizzle-orm';
import { Label } from '@/types';
import { getSessionAccess } from '@/lib/sessions/access';
import { canEditRole } from '@/lib/access/org-edit';
import { DEFAULT_LABEL_COLOR, isLabelColor, LabelColor, toLabelColor } from './colors';
import { MAX_LABEL_NAME_LENGTH } from './limits';

export { MAX_LABEL_NAME_LENGTH };
export const MAX_LABEL_DESCRIPTION_LENGTH = 500;

export type LabelRow = {
  id: string;
  name: string;
  description: string | null;
  color: string;
  ownerUserId: string;
  ownerEmail: string | null;
  createdAt: Date | null;
  updatedAt: Date | null;
};

export function mapLabel(row: LabelRow): Label {
  return {
    id: row.id,
    name: row.name,
    description: row.description,
    color: toLabelColor(row.color),
    owner: { id: row.ownerUserId, email: row.ownerEmail },
    created_at: row.createdAt?.toISOString() ?? '',
    updated_at: row.updatedAt?.toISOString() ?? '',
  };
}

const labelSelection = {
  id: labels.id,
  name: labels.name,
  description: labels.description,
  color: labels.color,
  ownerUserId: labels.ownerUserId,
  ownerEmail: profiles.email,
  createdAt: labels.createdAt,
  updatedAt: labels.updatedAt,
};

/**
 * Parses the `labels=<id>,<id>` query param. Non-uuid entries are dropped so a
 * malformed param degrades to "no filter" instead of a 500 from Postgres.
 */
const UUID_RE = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;

export function parseLabelFilter(param: string | null): string[] {
  if (!param) return [];
  return [...new Set(param.split(',').map((s) => s.trim()).filter((s) => UUID_RE.test(s)))];
}

/**
 * Labels for a batch of sessions, keyed by session id. One query, no N+1.
 */
export async function getLabelsForSessions(sessionIds: string[]): Promise<Map<string, Label[]>> {
  const byId = new Map<string, Label[]>();
  if (sessionIds.length === 0) return byId;

  const rows = await db
    .select({ sessionId: sessionLabels.sessionId, ...labelSelection })
    .from(sessionLabels)
    .innerJoin(labels, eq(labels.id, sessionLabels.labelId))
    .innerJoin(profiles, eq(profiles.id, labels.ownerUserId))
    .where(inArray(sessionLabels.sessionId, sessionIds))
    .orderBy(labels.name);

  for (const row of rows) {
    const list = byId.get(row.sessionId) ?? [];
    list.push(mapLabel(row));
    byId.set(row.sessionId, list);
  }
  return byId;
}

/**
 * Labels for a batch of dashboards, keyed by dashboard id.
 */
export async function getLabelsForDashboards(dashboardIds: string[]): Promise<Map<string, Label[]>> {
  const byId = new Map<string, Label[]>();
  if (dashboardIds.length === 0) return byId;

  const rows = await db
    .select({ dashboardId: dashboardLabels.dashboardId, ...labelSelection })
    .from(dashboardLabels)
    .innerJoin(labels, eq(labels.id, dashboardLabels.labelId))
    .innerJoin(profiles, eq(profiles.id, labels.ownerUserId))
    .where(inArray(dashboardLabels.dashboardId, dashboardIds))
    .orderBy(labels.name);

  for (const row of rows) {
    const list = byId.get(row.dashboardId) ?? [];
    list.push(mapLabel(row));
    byId.set(row.dashboardId, list);
  }
  return byId;
}

/**
 * Labels for a batch of papers, keyed by paper id.
 */
export async function getLabelsForPapers(paperIds: string[]): Promise<Map<string, Label[]>> {
  const byId = new Map<string, Label[]>();
  if (paperIds.length === 0) return byId;

  const rows = await db
    .select({ paperId: paperLabels.paperId, ...labelSelection })
    .from(paperLabels)
    .innerJoin(labels, eq(labels.id, paperLabels.labelId))
    .innerJoin(profiles, eq(profiles.id, labels.ownerUserId))
    .where(inArray(paperLabels.paperId, paperIds))
    .orderBy(labels.name);

  for (const row of rows) {
    const list = byId.get(row.paperId) ?? [];
    list.push(mapLabel(row));
    byId.set(row.paperId, list);
  }
  return byId;
}

/** Labels attached to a single session. */
export async function getSessionLabels(sessionId: string): Promise<Label[]> {
  return (await getLabelsForSessions([sessionId])).get(sessionId) ?? [];
}

/** Labels attached to a single dashboard. */
export async function getDashboardLabels(dashboardId: string): Promise<Label[]> {
  return (await getLabelsForDashboards([dashboardId])).get(dashboardId) ?? [];
}

/** Labels attached to a single paper. */
export async function getPaperLabels(paperId: string): Promise<Label[]> {
  return (await getLabelsForPapers([paperId])).get(paperId) ?? [];
}

/**
 * SQL predicate: the session carries **every** label in `labelIds`. AND semantics
 * mean each chip the user adds narrows the result set, which is what filter chips
 * are expected to do.
 */
export function sessionHasAllLabels(labelIds: string[]): SQL {
  return sql`(
    SELECT COUNT(DISTINCT ${sessionLabels.labelId}) FROM ${sessionLabels}
    WHERE ${sessionLabels.sessionId} = ${sessions.id}
      AND ${sessionLabels.labelId} IN (${sql.join(labelIds.map((id) => sql`${id}::uuid`), sql`, `)})
  ) = ${labelIds.length}`;
}

/** SQL predicate: the dashboard carries every label in `labelIds`. */
export function dashboardHasAllLabels(labelIds: string[]): SQL {
  return sql`(
    SELECT COUNT(DISTINCT ${dashboardLabels.labelId}) FROM ${dashboardLabels}
    WHERE ${dashboardLabels.dashboardId} = ${dashboards.id}
      AND ${dashboardLabels.labelId} IN (${sql.join(labelIds.map((id) => sql`${id}::uuid`), sql`, `)})
  ) = ${labelIds.length}`;
}

/** SQL predicate: the paper carries every label in `labelIds`. */
export function paperHasAllLabels(labelIds: string[]): SQL {
  return sql`(
    SELECT COUNT(DISTINCT ${paperLabels.labelId}) FROM ${paperLabels}
    WHERE ${paperLabels.paperId} = ${papers.id}
      AND ${paperLabels.labelId} IN (${sql.join(labelIds.map((id) => sql`${id}::uuid`), sql`, `)})
  ) = ${labelIds.length}`;
}

/**
 * SQL predicate: the session carries a label whose name matches `pattern`.
 * Lets a free-text search box find items by label without touching filter chips.
 */
export function sessionMatchesLabelName(pattern: string): SQL {
  return sql`EXISTS (
    SELECT 1 FROM ${sessionLabels}
    JOIN ${labels} ON ${labels.id} = ${sessionLabels.labelId}
    WHERE ${sessionLabels.sessionId} = ${sessions.id} AND ${labels.name} ILIKE ${pattern}
  )`;
}

/** SQL predicate: the dashboard carries a label whose name matches `pattern`. */
export function dashboardMatchesLabelName(pattern: string): SQL {
  return sql`EXISTS (
    SELECT 1 FROM ${dashboardLabels}
    JOIN ${labels} ON ${labels.id} = ${dashboardLabels.labelId}
    WHERE ${dashboardLabels.dashboardId} = ${dashboards.id} AND ${labels.name} ILIKE ${pattern}
  )`;
}

/** SQL predicate: the paper carries a label whose name matches `pattern`. */
export function paperMatchesLabelName(pattern: string): SQL {
  return sql`EXISTS (
    SELECT 1 FROM ${paperLabels}
    JOIN ${labels} ON ${labels.id} = ${paperLabels.labelId}
    WHERE ${paperLabels.paperId} = ${papers.id} AND ${labels.name} ILIKE ${pattern}
  )`;
}

/**
 * A unique violation (23505) from inserting or renaming a label: another write
 * in the same org took the name first (labels_org_name_lower_key).
 */
export function isLabelNameTaken(err: unknown): boolean {
  const code = (e: unknown) => (e as { code?: string } | null)?.code;
  return code(err) === '23505' || code((err as { cause?: unknown } | null)?.cause) === '23505';
}

/** Looks a label up by name in an org, case-insensitively. */
export async function findLabelByName(name: string, orgId: string) {
  const [row] = await db
    .select({ ...labelSelection })
    .from(labels)
    .innerJoin(profiles, eq(profiles.id, labels.ownerUserId))
    .where(and(eq(labels.orgId, orgId), sql`lower(${labels.name}) = lower(${name})`))
    .limit(1);
  return row ?? null;
}

/** Fetches a single label of an org by id, with its owner joined in. */
export async function findLabelById(id: string, orgId: string) {
  const [row] = await db
    .select({ ...labelSelection })
    .from(labels)
    .innerJoin(profiles, eq(profiles.id, labels.ownerUserId))
    .where(and(eq(labels.id, id), eq(labels.orgId, orgId)))
    .limit(1);
  return row ?? null;
}

/**
 * Validates and normalises a label name. Returns an error string when invalid.
 */
export function normalizeLabelName(raw: unknown): { name: string } | { error: string } {
  if (typeof raw !== 'string') return { error: 'Label name is required' };
  const name = raw.trim().replace(/\s+/g, ' ');
  if (!name) return { error: 'Label name is required' };
  if (name.length > MAX_LABEL_NAME_LENGTH) {
    return { error: `Label name must be ${MAX_LABEL_NAME_LENGTH} characters or fewer` };
  }
  if (name.includes(',')) return { error: 'Label names cannot contain commas' };
  return { name };
}

/**
 * Validates a color token. Anything not in the palette is rejected rather than
 * silently defaulted, so a client bug surfaces instead of quietly picking slate.
 */
export function normalizeLabelColor(raw: unknown): { color: LabelColor } | { error: string } {
  if (raw === undefined || raw === null || raw === '') return { color: DEFAULT_LABEL_COLOR };
  if (!isLabelColor(raw)) return { error: `"${String(raw)}" is not a valid label color` };
  return { color: raw };
}

/** Validates a description. Empty strings normalise to null. */
export function normalizeLabelDescription(raw: unknown): { description: string | null } | { error: string } {
  if (raw === undefined || raw === null) return { description: null };
  if (typeof raw !== 'string') return { error: 'Description must be a string' };
  const description = raw.trim();
  if (description.length > MAX_LABEL_DESCRIPTION_LENGTH) {
    return { error: `Description must be ${MAX_LABEL_DESCRIPTION_LENGTH} characters or fewer` };
  }
  return { description: description || null };
}

/**
 * Can the user attach/detach labels on this conversation? Mirrors the `canEdit`
 * rule in /api/sessions: the owner, an editor member, or an org-wide editor.
 */
export async function canEditSessionLabels(sessionId: string, userId: string, orgId: string): Promise<boolean> {
  const access = await getSessionAccess(sessionId, userId, orgId);
  return canEditRole(access?.role ?? null);
}
