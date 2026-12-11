import { NextRequest, NextResponse } from 'next/server';
import { getAuthenticatedUser } from '@/lib/db/helpers';
import { resolveOrgId } from '@/lib/orgs/context';
import { loadOwnOrgPaper } from '@/lib/paper/access';
import { paperAssetBytes } from '@/lib/paper/assets';
import { createPaper, ownerOf, toSummary } from '@/lib/paper/service';
import { readPaperJSON } from '@/lib/paper/sync';
import { duplicateBytes } from '@/lib/paper/sync-rate';

/** POST: a private copy for the caller, of anything they can view in their org (comments and history stay behind). */
export async function POST(_request: NextRequest, { params }: { params: Promise<{ id: string }> }) {
  const { id } = await params;
  const user = await getAuthenticatedUser();
  if (!user) return NextResponse.json({ error: 'Unauthorized' }, { status: 401 });
  const orgId = await resolveOrgId(user);
  const loaded = await loadOwnOrgPaper(id, user, orgId);
  if (!loaded) return NextResponse.json({ error: 'Paper not found' }, { status: 404 });
  const content = await readPaperJSON(id, orgId);
  // Any viewer may copy, images included (up to 100 MB a paper): bounded per user by what a copy may take.
  const wait = duplicateBytes.take(user.id, JSON.stringify(content ?? null).length + (await paperAssetBytes(id, orgId)));
  if (wait > 0) return NextResponse.json({ error: 'Too many copies made at once' }, { status: 429, headers: { 'Retry-After': String(Math.ceil(wait / 1000)) } });
  const paper = await createPaper({ userId: user.id, orgId, title: `${loaded.paper.title} (copy)`, content: content ?? undefined, copyAssetsFrom: id });
  return NextResponse.json(toSummary(paper, await ownerOf(user.id), user.id), { status: 201 });
}
