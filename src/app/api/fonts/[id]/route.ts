import { NextRequest, NextResponse } from 'next/server';
import { and, eq } from 'drizzle-orm';
import { getAuthenticatedUser } from '@/lib/db/helpers';
import { resolveOrgId } from '@/lib/orgs/context';
import { db } from '@/lib/db';
import { customFonts } from '@/lib/db/schema';
import { findFontSummary } from '@/lib/fonts/queries';
import { isFontStyle, normalizeFontFamily, normalizeFontWeight } from '@/lib/fonts/types';

/**
 * Loads the face and checks the caller may change it. Returns a NextResponse
 * on failure so callers can `if ('response' in x) return x.response`.
 */
async function loadManageable(id: string) {
  const user = await getAuthenticatedUser();
  if (!user) {
    return { response: NextResponse.json({ error: 'Unauthorized' }, { status: 401 }) };
  }

  const orgId = await resolveOrgId(user);
  const font = await findFontSummary(id, user, orgId);
  if (!font) {
    return { response: NextResponse.json({ error: 'Font not found' }, { status: 404 }) };
  }

  if (!font.can_manage) {
    return {
      response: NextResponse.json(
        {
          error: `Only ${font.uploaded_by.email ?? 'the uploader'} or an admin can change this font.`,
        },
        { status: 403 },
      ),
    };
  }

  return { user, orgId, font };
}

/**
 * PATCH /api/fonts/[id] — correct the family name, style or weight of a face
 * when auto-detection got it wrong. Uploader or admin only.
 */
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

  const { family, style, weight } = (body ?? {}) as {
    family?: unknown;
    style?: unknown;
    weight?: unknown;
  };

  const updates: { family?: string; style?: 'normal' | 'italic'; weight?: string } = {};

  if (family !== undefined) {
    const result = normalizeFontFamily(family);
    if ('error' in result) return NextResponse.json({ error: result.error }, { status: 400 });
    updates.family = result.family;
  }
  if (style !== undefined) {
    if (!isFontStyle(style)) {
      return NextResponse.json({ error: 'Style must be "normal" or "italic"' }, { status: 400 });
    }
    updates.style = style;
  }
  if (weight !== undefined) {
    const result = normalizeFontWeight(weight);
    if ('error' in result) return NextResponse.json({ error: result.error }, { status: 400 });
    updates.weight = result.weight;
  }

  if (Object.keys(updates).length === 0) {
    return NextResponse.json({ error: 'Nothing to update' }, { status: 400 });
  }

  await db.update(customFonts).set(updates).where(and(eq(customFonts.id, id), eq(customFonts.orgId, loaded.orgId)));

  return NextResponse.json({ font: await findFontSummary(id, loaded.user, loaded.orgId) });
}

/** DELETE /api/fonts/[id] — remove a face. Uploader or admin only. */
export async function DELETE(
  _request: NextRequest,
  { params }: { params: Promise<{ id: string }> },
) {
  const { id } = await params;
  const loaded = await loadManageable(id);
  if ('response' in loaded) return loaded.response;

  await db.delete(customFonts).where(and(eq(customFonts.id, id), eq(customFonts.orgId, loaded.orgId)));

  return NextResponse.json({ deleted: true });
}
