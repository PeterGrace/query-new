import { NextRequest, NextResponse } from 'next/server';
import { getAuthenticatedUser } from '@/lib/db/helpers';
import { resolveOrgId } from '@/lib/orgs/context';
import { isAdmin } from '@/lib/admin';
import { db } from '@/lib/db';
import { labels } from '@/lib/db/schema';
import { and, eq, sql } from 'drizzle-orm';
import { LabelSummary } from '@/types';
import {
  findLabelById,
  isLabelNameTaken,
  normalizeLabelColor,
  normalizeLabelDescription,
  normalizeLabelName,
} from '@/lib/labels/queries';
import { toLabelColor } from '@/lib/labels/colors';

/**
 * Loads the label and checks the caller may change it. Returns a NextResponse
 * on failure so callers can `if ('response' in x) return x.response`.
 */
async function loadManageable(id: string) {
  const user = await getAuthenticatedUser();
  if (!user) {
    return { response: NextResponse.json({ error: 'Unauthorized' }, { status: 401 }) };
  }

  const orgId = await resolveOrgId(user);
  const label = await findLabelById(id, orgId);
  if (!label) {
    return { response: NextResponse.json({ error: 'Label not found' }, { status: 404 }) };
  }

  if (!(await isAdmin(user.email, orgId)) && label.ownerUserId !== user.id) {
    return {
      response: NextResponse.json(
        {
          error: `Only ${label.ownerEmail ?? 'the owner'} or an admin can change this label.`,
        },
        { status: 403 },
      ),
    };
  }

  return { user, label, orgId };
}

/** PATCH /api/labels/[id] — rename or re-describe. Owner or admin only. */
export async function PATCH(
  request: NextRequest,
  { params }: { params: Promise<{ id: string }> },
) {
  const { id } = await params;
  const loaded = await loadManageable(id);
  if ('response' in loaded) return loaded.response;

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

  const updates: {
    name?: string;
    description?: string | null;
    color?: string;
    updatedAt: Date;
  } = {
    updatedAt: new Date(),
  };

  if (rawName !== undefined) {
    const nameResult = normalizeLabelName(rawName);
    if ('error' in nameResult) {
      return NextResponse.json({ error: nameResult.error }, { status: 400 });
    }
    updates.name = nameResult.name;
  }

  if (rawDescription !== undefined) {
    const descriptionResult = normalizeLabelDescription(rawDescription);
    if ('error' in descriptionResult) {
      return NextResponse.json({ error: descriptionResult.error }, { status: 400 });
    }
    updates.description = descriptionResult.description;
  }

  if (rawColor !== undefined) {
    const colorResult = normalizeLabelColor(rawColor);
    if ('error' in colorResult) {
      return NextResponse.json({ error: colorResult.error }, { status: 400 });
    }
    updates.color = colorResult.color;
  }

  if (updates.name && updates.name.toLowerCase() !== loaded.label.name.toLowerCase()) {
    const [clash] = await db
      .select({ id: labels.id })
      .from(labels)
      .where(and(eq(labels.orgId, loaded.orgId), sql`lower(${labels.name}) = lower(${updates.name}) AND ${labels.id} <> ${id}`))
      .limit(1);
    if (clash) {
      return NextResponse.json(
        { error: `A label named "${updates.name}" already exists.` },
        { status: 409 },
      );
    }
  }

  let updated;
  try {
    [updated] = await db
      .update(labels)
      .set(updates)
      .where(and(eq(labels.id, id), eq(labels.orgId, loaded.orgId)))
      .returning();
  } catch (err) {
    if (!isLabelNameTaken(err)) throw err;
    return NextResponse.json({ error: `A label named "${updates.name}" already exists.` }, { status: 409 });
  }

  const payload: LabelSummary = {
    id: updated.id,
    name: updated.name,
    description: updated.description,
    color: toLabelColor(updated.color),
    owner: { id: loaded.label.ownerUserId, email: loaded.label.ownerEmail },
    created_at: updated.createdAt?.toISOString() ?? '',
    updated_at: updated.updatedAt?.toISOString() ?? '',
    session_count: 0,
    dashboard_count: 0,
    paper_count: 0,
    can_manage: true,
  };

  return NextResponse.json({ label: payload });
}

/**
 * DELETE /api/labels/[id] — owner or admin only. Assignments cascade, so the
 * label disappears from every conversation and dashboard that carried it.
 */
export async function DELETE(
  _request: NextRequest,
  { params }: { params: Promise<{ id: string }> },
) {
  const { id } = await params;
  const loaded = await loadManageable(id);
  if ('response' in loaded) return loaded.response;

  await db.delete(labels).where(and(eq(labels.id, id), eq(labels.orgId, loaded.orgId)));

  return NextResponse.json({ deleted: true });
}
