import { and, desc, eq, ilike, inArray, or, sql } from 'drizzle-orm';
import { db } from '@/lib/db';
import { paperAssets, papers, paperVersions, profiles, sessionMembers, sessions } from '@/lib/db/schema';
import { decidePaperAccess, paperRowColumns, sessionViewAccessFor, type PaperAccess, type PaperRow } from './access';
import { markdownToBlocks } from './markdown';
import { withAssetSrc } from './edit';
import { docFromUpdate, docToJSON, excerptOf, plainText } from './ydoc';
import { initialState } from './sync';
import type { PaperDetail, PaperSummary, PMNode } from './types';
import type { Label } from '@/types';
import { getLabelsForPapers, paperHasAllLabels, paperMatchesLabelName } from '@/lib/labels/queries';

export const PAPER_TITLE_MAX = 200;

export function cleanTitle(raw: unknown, fallback = 'Untitled'): string {
  const title = typeof raw === 'string' ? raw.replace(/\s+/g, ' ').trim().slice(0, PAPER_TITLE_MAX) : '';
  return title || fallback;
}

export interface CreatePaperInput {
  userId: string;
  orgId: string;
  title?: string;
  /** Initial content as Markdown. */
  markdown?: string;
  /** Initial content as ProseMirror JSON (a duplicate, a template); wins over markdown. */
  content?: PMNode;
  viewAccess?: 'private' | 'org' | 'public';
  editAccess?: 'private' | 'org';
  /** A duplicate's source paper (same org): the images `content` uses are copied to the new paper. */
  copyAssetsFrom?: string;
}

export function assetIdsIn(nodes: PMNode[] | undefined, out = new Set<string>()): Set<string> {
  for (const node of nodes ?? []) {
    const assetId = node.type === 'image' ? (node.attrs?.assetId as string | null) : null;
    if (assetId) out.add(assetId);
    assetIdsIn(node.content, out);
  }
  return out;
}

function remapAssetIds(nodes: PMNode[], ids: Map<string, string>): PMNode[] {
  return nodes.map((node) => {
    const assetId = node.type === 'image' ? (node.attrs?.assetId as string | null) : null;
    return {
      ...node,
      ...(assetId && ids.has(assetId) && { attrs: { ...node.attrs, assetId: ids.get(assetId) } }),
      ...(node.content && { content: remapAssetIds(node.content, ids) }),
    };
  });
}

/** The session, the paper and its baseline version, in one transaction (as decks do). */
export async function createPaper(input: CreatePaperInput): Promise<PaperRow> {
  const title = cleanTitle(input.title);
  const viewAccess = input.viewAccess ?? 'private';
  const editAccess = input.editAccess ?? 'private';
  const paperId = crypto.randomUUID();
  let baseDoc: PMNode = input.content ?? { type: 'doc', content: input.markdown ? markdownToBlocks(input.markdown) : [{ type: 'paragraph' }] };
  // A copy's images get new asset ids, made here so the content can name them
  // before the rows exist, and point at the new paper's asset route.
  const assetIds = new Map(input.copyAssetsFrom ? [...assetIdsIn(baseDoc.content)].map((id) => [id, crypto.randomUUID()] as const) : []);
  if (input.copyAssetsFrom) baseDoc = { ...baseDoc, content: withAssetSrc(remapAssetIds(baseDoc.content ?? [], assetIds), paperId) };
  const state = initialState(baseDoc);
  // The stored state's JSON carries the ids the blocks were given.
  const content = docToJSON(docFromUpdate(state));
  return db.transaction(async (tx) => {
    const [session] = await tx
      .insert(sessions)
      .values({ userId: input.userId, orgId: input.orgId, title: `Paper: ${title}`, viewAccess: sessionViewAccessFor(viewAccess), editAccess })
      .returning({ id: sessions.id });
    const [paper] = await tx
      .insert(papers)
      .values({
        id: paperId,
        userId: input.userId,
        orgId: input.orgId,
        sessionId: session.id,
        title,
        viewAccess,
        editAccess,
        ydocState: state,
        contentText: plainText(content),
        lastEditedBy: input.userId,
      })
      .returning();
    if (input.copyAssetsFrom && assetIds.size > 0) {
      const source = input.copyAssetsFrom;
      const newId = sql.join([...assetIds].map(([from, to]) => sql`WHEN ${from}::uuid THEN ${to}::uuid`), sql` `);
      // Copied inside Postgres: up to the paper's whole image budget, which
      // shouldn't pass through Node in one select.
      await tx.insert(paperAssets).select((qb) =>
        qb
          .select({
            id: sql<string>`CASE ${paperAssets.id} ${newId} END`.as('id'),
            paperId: sql<string>`${paperId}::uuid`.as('paper_id'),
            orgId: paperAssets.orgId,
            content: paperAssets.content,
            contentType: paperAssets.contentType,
            sha256: paperAssets.sha256,
            bytes: paperAssets.bytes,
            source: paperAssets.source,
            createdBy: sql<string>`${input.userId}::uuid`.as('created_by'),
            createdAt: sql<Date>`now()`.as('created_at'),
          })
          .from(paperAssets)
          .where(and(eq(paperAssets.paperId, source), eq(paperAssets.orgId, input.orgId), inArray(paperAssets.id, [...assetIds.keys()]))),
      );
    }
    // Images in the content can only point at this paper once it has an id.
    const withSrc = { ...content, content: withAssetSrc(content.content ?? [], paper.id) };
    await tx.insert(paperVersions).values({
      paperId: paper.id,
      orgId: input.orgId,
      versionNumber: 1,
      content: withSrc as unknown as Record<string, unknown>,
      contentText: paper.contentText,
      authorKind: 'baseline',
      authorUserId: input.userId,
      label: 'Created',
    });
    return paper;
  });
}

export function paperUrl(baseUrl: string, paperId: string): string {
  return `${baseUrl.replace(/\/$/, '')}/paper/${paperId}`;
}

export function toSummary(row: PaperRow, owner: { id: string; email: string | null }, viewerId: string | null, labels: Label[] = []): PaperSummary {
  return {
    id: row.id,
    title: row.title,
    icon: row.icon,
    session_id: row.sessionId,
    view_access: row.viewAccess,
    edit_access: row.editAccess,
    owner,
    is_owner: viewerId === row.userId,
    updated_at: row.updatedAt.toISOString(),
    created_at: row.createdAt.toISOString(),
    excerpt: excerptOf(row.contentText),
    labels,
  };
}

export function toDetail(row: PaperRow, owner: { id: string; email: string | null }, viewerId: string | null, access: PaperAccess, canRun: boolean, labels: Label[] = []): PaperDetail {
  return {
    ...toSummary(row, owner, viewerId, labels),
    role: access.role,
    can_edit: access.canEdit,
    can_comment: access.canComment,
    can_run: canRun,
    viewer_id: viewerId,
  };
}

export async function ownerOf(userId: string): Promise<{ id: string; email: string | null }> {
  const [owner] = await db.select({ id: profiles.id, email: profiles.email }).from(profiles).where(eq(profiles.id, userId));
  return owner ?? { id: userId, email: null };
}

export interface ListPapersOptions {
  query?: string;
  /** 'mine': owned; 'shared': others' the user may see. Default: both. */
  scope?: 'all' | 'mine' | 'shared';
  /** Only papers carrying every one of these labels. */
  labelIds?: string[];
  limit?: number;
}

/** Papers the user may open in their org, newest first. */
export async function listPapers(userId: string, orgId: string, opts: ListPapersOptions = {}): Promise<PaperSummary[]> {
  const memberRows = await db
    .select({ sessionId: sessionMembers.sessionId, role: sessionMembers.role, invitedBy: sessionMembers.invitedBy })
    .from(sessionMembers)
    .innerJoin(papers, eq(papers.sessionId, sessionMembers.sessionId))
    .where(and(eq(sessionMembers.userId, userId), eq(papers.orgId, orgId)))
    // Invited collaborators only, as paperMemberRole decides.
    .then((rows) => rows.filter((m) => m.invitedBy));
  const memberSessions = memberRows.map((m) => m.sessionId);
  const visible = or(
    eq(papers.userId, userId),
    inArray(papers.viewAccess, ['org', 'public']),
    eq(papers.editAccess, 'org'),
    ...(memberSessions.length ? [inArray(papers.sessionId, memberSessions)] : []),
  );
  const scope =
    opts.scope === 'mine' ? eq(papers.userId, userId) : opts.scope === 'shared' ? sql`${papers.userId} <> ${userId}` : undefined;
  const q = opts.query?.trim();
  const pattern = q ? `%${q.replace(/[%_\\]/g, '\\$&')}%` : null;
  const search = pattern ? or(ilike(papers.title, pattern), ilike(papers.contentText, pattern), paperMatchesLabelName(pattern)) : undefined;
  const labelled = opts.labelIds?.length ? paperHasAllLabels(opts.labelIds) : undefined;
  const rows = await db
    .select({ paper: paperRowColumns, ownerEmail: profiles.email })
    .from(papers)
    .leftJoin(profiles, eq(profiles.id, papers.userId))
    .where(and(eq(papers.orgId, orgId), visible, scope, search, labelled))
    .orderBy(desc(papers.updatedAt))
    .limit(Math.min(opts.limit ?? 100, 200));
  const roles = new Map(memberRows.map((m) => [m.sessionId, m.role]));
  const shown = rows.filter((r) => decidePaperAccess(r.paper, userId, roles.get(r.paper.sessionId) ?? null).canView);
  const labels = await getLabelsForPapers(shown.map((r) => r.paper.id));
  return shown.map((r) => toSummary(r.paper, { id: r.paper.userId, email: r.ownerEmail }, userId, labels.get(r.paper.id) ?? []));
}
