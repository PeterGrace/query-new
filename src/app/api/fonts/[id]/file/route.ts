import { NextRequest, NextResponse } from 'next/server';
import { and, eq } from 'drizzle-orm';
import { getAuthenticatedUser } from '@/lib/db/helpers';
import { resolveOrgId } from '@/lib/orgs/context';
import { db } from '@/lib/db';
import { customFonts } from '@/lib/db/schema';

/**
 * GET /api/fonts/[id]/file — the font binary, referenced from the injected
 * `@font-face` rules. Rows are immutable (a re-upload gets a new id), so the
 * browser may cache this for as long as it likes; `private` keeps shared
 * caches out of it since the URL sits behind the login cookie.
 */
export async function GET(
  _request: NextRequest,
  { params }: { params: Promise<{ id: string }> },
) {
  const user = await getAuthenticatedUser();
  if (!user) {
    return NextResponse.json({ error: 'Unauthorized' }, { status: 401 });
  }
  const orgId = await resolveOrgId(user);

  const { id } = await params;
  if (!/^[0-9a-f-]{36}$/i.test(id)) {
    return NextResponse.json({ error: 'Font not found' }, { status: 404 });
  }

  const [row] = await db
    .select({
      data: customFonts.data,
      mediaType: customFonts.mediaType,
      fileName: customFonts.fileName,
    })
    .from(customFonts)
    .where(and(eq(customFonts.id, id), eq(customFonts.orgId, orgId)))
    .limit(1);

  if (!row) {
    return NextResponse.json({ error: 'Font not found' }, { status: 404 });
  }

  const body = new Uint8Array(row.data);
  const fallbackName = row.fileName.replace(/[^a-zA-Z0-9._ -]/g, '_') || 'font';
  // RFC 6266/5987: keep the quoted fallback ASCII and encode UTF-8 separately.
  // Buffer normalizes lone surrogates so encodeURIComponent cannot throw.
  const encodedName = encodeURIComponent(Buffer.from(row.fileName).toString('utf8'))
    .replace(/['()*]/g, (char) => `%${char.charCodeAt(0).toString(16).toUpperCase()}`);
  return new NextResponse(body, {
    status: 200,
    headers: {
      'Content-Type': row.mediaType,
      'Content-Length': String(body.byteLength),
      'Content-Disposition': `inline; filename="${fallbackName}"; filename*=UTF-8''${encodedName}`,
      'Cache-Control': 'private, max-age=31536000, immutable',
      'X-Content-Type-Options': 'nosniff',
    },
  });
}
