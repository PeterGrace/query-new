import { NextRequest, NextResponse } from 'next/server';
import { getAuthenticatedUser } from '@/lib/db/helpers';
import { resolveOrgId } from '@/lib/orgs/context';
import { isAdmin } from '@/lib/admin';
import { db } from '@/lib/db';
import { labels, profiles, sessionLabels, dashboardLabels, paperLabels } from '@/lib/db/schema';
import { and, asc, eq, ilike, or, sql, SQL } from 'drizzle-orm';
import { LabelSummary } from '@/types';
import {
  findLabelByName,
  isLabelNameTaken,
  normalizeLabelColor,
  normalizeLabelDescription,
  normalizeLabelName,
} from '@/lib/labels/queries';
import { colorForName, toLabelColor } from '@/lib/labels/colors';

const DEFAULT_LIMIT = 200;
const MAX_LIMIT = 500;

function toSummary(row: {
  id: string;
  name: string;
  description: string | null;
  color: string;
  ownerUserId: string;
  ownerEmail: string | null;
  createdAt: Date | null;
  updatedAt: Date | null;
  sessionCount?: number;
  dashboardCount?: number;
  paperCount?: number;
}, canManage: boolean): LabelSummary {
  return {
    id: row.id,
    name: row.name,
    description: row.description,
    color: toLabelColor(row.color),
    owner: { id: row.ownerUserId, email: row.ownerEmail },
    created_at: row.createdAt?.toISOString() ?? '',
    updated_at: row.updatedAt?.toISOString() ?? '',
    session_count: row.sessionCount ?? 0,
    dashboard_count: row.dashboardCount ?? 0,
    paper_count: row.paperCount ?? 0,
    can_manage: canManage,
  };
}

/**
 * GET /api/labels — the shared label catalog.
 *
 * `search` filters on name and description, `mine=true` narrows to labels the
 * caller owns. Every row carries usage counts and a `can_manage` flag so the UI
 * knows whether to offer an edit affordance without a second round trip.
 */
export async function GET(request: NextRequest) {
  const user = await getAuthenticatedUser();
  if (!user) {
    return NextResponse.json({ error: 'Unauthorized' }, { status: 401 });
  }

  const orgId = await resolveOrgId(user);
  const url = new URL(request.url);
  const search = url.searchParams.get('search')?.trim() ?? '';
  const mineOnly = url.searchParams.get('mine') === 'true';
  const limitParam = Number(url.searchParams.get('limit') ?? DEFAULT_LIMIT);
  const limit = Math.min(
    Math.max(1, Number.isFinite(limitParam) ? limitParam : DEFAULT_LIMIT),
    MAX_LIMIT,
  );

  const sessionCountSql = sql<number>`(
    SELECT COUNT(*)::int FROM ${sessionLabels}
    WHERE ${sessionLabels.labelId} = ${labels.id}
  )`;

  const dashboardCountSql = sql<number>`(
    SELECT COUNT(*)::int FROM ${dashboardLabels}
    WHERE ${dashboardLabels.labelId} = ${labels.id}
  )`;

  const paperCountSql = sql<number>`(
    SELECT COUNT(*)::int FROM ${paperLabels}
    WHERE ${paperLabels.labelId} = ${labels.id}
  )`;

  const conditions: SQL[] = [];
  if (search) {
    const pattern = `%${search}%`;
    const match = or(ilike(labels.name, pattern), ilike(labels.description, pattern));
    if (match) conditions.push(match);
  }
  if (mineOnly) conditions.push(eq(labels.ownerUserId, user.id));

  const rows = await db
    .select({
      id: labels.id,
      name: labels.name,
      description: labels.description,
      color: labels.color,
      ownerUserId: labels.ownerUserId,
      ownerEmail: profiles.email,
      createdAt: labels.createdAt,
      updatedAt: labels.updatedAt,
      sessionCount: sessionCountSql,
      dashboardCount: dashboardCountSql,
      paperCount: paperCountSql,
    })
    .from(labels)
    .innerJoin(profiles, eq(profiles.id, labels.ownerUserId))
    .where(and(eq(labels.orgId, orgId), ...conditions))
    .orderBy(asc(labels.name))
    .limit(limit);

  const admin = await isAdmin(user.email, orgId);

  return NextResponse.json({
    labels: rows.map((row) => toSummary(row, admin || row.ownerUserId === user.id)),
  });
}

/**
 * POST /api/labels — create a label, or update it when the name already exists.
 *
 * Anyone may create. When the name is taken, the description is updated only if
 * the caller owns the label or is an admin; otherwise the existing label is
 * returned untouched with a 403 so the client can explain why.
 */
export async function POST(request: NextRequest) {
  const user = await getAuthenticatedUser();
  if (!user) {
    return NextResponse.json({ error: 'Unauthorized' }, { status: 401 });
  }

  let body: unknown;
  try {
    body = await request.json();
  } catch {
    return NextResponse.json({ error: 'Invalid JSON body' }, { status: 400 });
  }

  const { name: rawName, description: rawDescription, color: rawColor } = (body ?? {}) as {
    name?: unknown;
    description?: unknown;
    color?: unknown;
  };

  const nameResult = normalizeLabelName(rawName);
  if ('error' in nameResult) {
    return NextResponse.json({ error: nameResult.error }, { status: 400 });
  }
  const descriptionResult = normalizeLabelDescription(rawDescription);
  if ('error' in descriptionResult) {
    return NextResponse.json({ error: descriptionResult.error }, { status: 400 });
  }
  const colorResult = normalizeLabelColor(rawColor);
  if ('error' in colorResult) {
    return NextResponse.json({ error: colorResult.error }, { status: 400 });
  }

  const orgId = await resolveOrgId(user);
  const existing = await findLabelByName(nameResult.name, orgId);

  if (existing) {
    const canManage = (await isAdmin(user.email, orgId)) || existing.ownerUserId === user.id;
    if (!canManage) {
      return NextResponse.json(
        {
          error: `"${existing.name}" already exists and is owned by ${existing.ownerEmail ?? 'another user'}. You can use it, but only its owner or an admin can change it.`,
          label: toSummary(existing, false),
        },
        { status: 403 },
      );
    }

    // Owner/admin re-submitting an existing name: treat it as an update. A
    // description is only overwritten when one was actually supplied, so
    // "create-or-attach" flows never blank out an existing description.
    const shouldUpdateDescription = rawDescription !== undefined;
    const shouldUpdateColor = rawColor !== undefined;
    const [updated] = await db
      .update(labels)
      .set({
        name: nameResult.name,
        ...(shouldUpdateDescription ? { description: descriptionResult.description } : {}),
        ...(shouldUpdateColor ? { color: colorResult.color } : {}),
        updatedAt: new Date(),
      })
      .where(and(eq(labels.id, existing.id), eq(labels.orgId, orgId)))
      .returning();

    return NextResponse.json({
      label: toSummary({ ...existing, ...updated, ownerEmail: existing.ownerEmail }, true),
      created: false,
    });
  }

  let created;
  try {
    [created] = await db
      .insert(labels)
      .values({
        name: nameResult.name,
        description: descriptionResult.description,
        // No explicit color: derive one from the name so labels are visually
        // distinct out of the box.
        color: rawColor === undefined ? colorForName(nameResult.name) : colorResult.color,
        ownerUserId: user.id,
        orgId,
      })
      .returning();
  } catch (err) {
    // Someone created the same name between our lookup and this insert. The
    // unique index on (org_id, lower(name)) is the source of truth — fall back to theirs.
    const raced = await findLabelByName(nameResult.name, orgId);
    if (!raced) {
      if (isLabelNameTaken(err)) {
        return NextResponse.json({ error: `A label named "${nameResult.name}" already exists.` }, { status: 409 });
      }
      throw err;
    }
    return NextResponse.json({
      label: toSummary(raced, (await isAdmin(user.email, orgId)) || raced.ownerUserId === user.id),
      created: false,
    });
  }

  return NextResponse.json(
    {
      label: toSummary({ ...created, ownerEmail: user.email }, true),
      created: true,
    },
    { status: 201 },
  );
}
