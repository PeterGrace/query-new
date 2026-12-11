import { NextRequest, NextResponse } from 'next/server';
import { and, desc, eq, sql } from 'drizzle-orm';
import { db } from '@/lib/db';
import { paperVersions, profiles } from '@/lib/db/schema';
import { getAuthenticatedUser } from '@/lib/db/helpers';
import { resolveOrgId } from '@/lib/orgs/context';
import { loadOwnOrgPaper } from '@/lib/paper/access';
import { readPaperJSON, saveVersionIfChanged } from '@/lib/paper/sync';
import { versionBytes } from '@/lib/paper/sync-rate';

/** GET: the paper's saved versions, newest first (no content). Editors only. */
export async function GET(_request: NextRequest, { params }: { params: Promise<{ id: string }> }) {
  const { id } = await params;
  const user = await getAuthenticatedUser();
  if (!user) return NextResponse.json({ error: 'Unauthorized' }, { status: 401 });
  const orgId = await resolveOrgId(user);
  const loaded = await loadOwnOrgPaper(id, user, orgId);
  if (!loaded?.access.canEdit) return NextResponse.json({ error: 'Not found' }, { status: 404 });
  const rows = await db
    .select({
      id: paperVersions.id,
      versionNumber: paperVersions.versionNumber,
      authorKind: paperVersions.authorKind,
      authorEmail: profiles.email,
      label: paperVersions.label,
      createdAt: paperVersions.createdAt,
      // Counted in Postgres: 200 versions of a large paper's text would otherwise all be read into Node for a number each.
      words: sql<number>`(SELECT count(*)::int FROM regexp_matches(${paperVersions.contentText}, '\\S+', 'g'))`,
    })
    .from(paperVersions)
    .leftJoin(profiles, eq(profiles.id, paperVersions.authorUserId))
    .where(and(eq(paperVersions.paperId, id), eq(paperVersions.orgId, orgId)))
    .orderBy(desc(paperVersions.versionNumber))
    .limit(200);
  return NextResponse.json({
    versions: rows.map((r) => ({
      id: r.id,
      version_number: r.versionNumber,
      author_kind: r.authorKind,
      author_email: r.authorEmail,
      label: r.label,
      created_at: r.createdAt.toISOString(),
      words: Number(r.words),
    })),
  });
}

/** POST { label? }: save the current content as a named version. */
export async function POST(request: NextRequest, { params }: { params: Promise<{ id: string }> }) {
  const { id } = await params;
  const user = await getAuthenticatedUser();
  if (!user) return NextResponse.json({ error: 'Unauthorized' }, { status: 401 });
  const orgId = await resolveOrgId(user);
  const loaded = await loadOwnOrgPaper(id, user, orgId);
  if (!loaded?.access.canEdit) return NextResponse.json({ error: 'Not found' }, { status: 404 });
  const body = (await request.json().catch(() => ({}))) as { label?: unknown };
  const label = typeof body.label === 'string' && body.label.trim() ? body.label.trim().slice(0, 120) : null;
  const content = await readPaperJSON(id, orgId);
  if (!content) return NextResponse.json({ error: 'Not found' }, { status: 404 });
  const wait = versionBytes.take(user.id, JSON.stringify(content).length);
  if (wait > 0) return NextResponse.json({ error: 'Too many versions saved at once' }, { status: 429, headers: { 'Retry-After': String(Math.ceil(wait / 1000)) } });
  const saved = await saveVersionIfChanged({ paperId: id, orgId, authorKind: 'user', authorUserId: user.id, label, content });
  return NextResponse.json({ id: saved.id, unchanged: !saved.created }, { status: saved.created ? 201 : 200 });
}
