import { and, asc, eq } from 'drizzle-orm';
import { db } from '@/lib/db';
import { customFonts, profiles } from '@/lib/db/schema';
import { isAdmin } from '@/lib/admin';
import type { CustomFontSummary, FontMediaType, FontStyle } from './types';

/** The catalog row without its binary — everything the UI and CSS builder need. */
const summaryColumns = {
  id: customFonts.id,
  family: customFonts.family,
  style: customFonts.style,
  weight: customFonts.weight,
  fileName: customFonts.fileName,
  mediaType: customFonts.mediaType,
  byteSize: customFonts.byteSize,
  uploadedBy: customFonts.uploadedBy,
  uploaderEmail: profiles.email,
  createdAt: customFonts.createdAt,
};

type SummaryRow = {
  id: string;
  family: string;
  style: string;
  weight: string;
  fileName: string;
  mediaType: string;
  byteSize: number;
  uploadedBy: string | null;
  uploaderEmail: string | null;
  createdAt: Date;
};

/** `isAdmin` is the caller's, resolved once per request rather than per font. */
export function canManageFont(
  user: { id: string; isAdmin: boolean },
  font: { uploadedBy: string | null },
): boolean {
  return user.isAdmin || font.uploadedBy === user.id;
}

export function toFontSummary(
  row: SummaryRow,
  user: { id: string; isAdmin: boolean },
): CustomFontSummary {
  return {
    id: row.id,
    family: row.family,
    style: row.style as FontStyle,
    weight: row.weight,
    file_name: row.fileName,
    media_type: row.mediaType as FontMediaType,
    byte_size: row.byteSize,
    uploaded_by: { id: row.uploadedBy, email: row.uploaderEmail },
    created_at: row.createdAt.toISOString(),
    can_manage: canManageFont(user, row),
  };
}

/** Every uploaded face, grouped by family name then upload order. */
export async function listFonts(user: { id: string; email: string }, orgId: string): Promise<CustomFontSummary[]> {
  const rows = await db
    .select(summaryColumns)
    .from(customFonts)
    .leftJoin(profiles, eq(profiles.id, customFonts.uploadedBy))
    .where(eq(customFonts.orgId, orgId))
    .orderBy(asc(customFonts.family), asc(customFonts.style), asc(customFonts.createdAt));
  const viewer = { id: user.id, isAdmin: await isAdmin(user.email, orgId) };
  return rows.map((row) => toFontSummary(row, viewer));
}

export async function findFontSummary(
  id: string,
  user: { id: string; email: string },
  orgId: string,
): Promise<CustomFontSummary | null> {
  const [row] = await db
    .select(summaryColumns)
    .from(customFonts)
    .leftJoin(profiles, eq(profiles.id, customFonts.uploadedBy))
    .where(and(eq(customFonts.id, id), eq(customFonts.orgId, orgId)))
    .limit(1);
  return row ? toFontSummary(row, { id: user.id, isAdmin: await isAdmin(user.email, orgId) }) : null;
}
