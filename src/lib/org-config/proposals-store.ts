import { and, count, desc, eq, sql } from 'drizzle-orm';
import { db } from '@/lib/db';
import {
  auditEvents,
  notifications,
  orgConfigProposals,
  profiles,
  runs,
  type OrgConfigProposalFile,
  type OrgConfigProposalStatus,
} from '@/lib/db/schema';
import type { OrgConfigTx } from './store';

// Server-only: app.org_config_proposals reads and writes, every one scoped to
// the org. The rules (what may be proposed, accepted or rejected) are
// ./proposals.ts's; this is only the SQL, so its tests can swap it out.

export type OrgConfigProposalRow = typeof orgConfigProposals.$inferSelect;

export interface OrgConfigProposalListItem {
  id: string;
  file: OrgConfigProposalFile;
  baseVersion: number;
  summary: string;
  rationale: string;
  status: OrgConfigProposalStatus;
  createdByEmail: string | null;
  sessionId: string | null;
  messageId: string | null;
  createdAt: Date;
  decidedBy: string | null;
  decidedAt: Date | null;
}

export interface NewOrgConfigProposal {
  file: OrgConfigProposalFile;
  baseVersion: number;
  proposedContent: string;
  summary: string;
  rationale: string;
  createdByUserId: string;
  sessionId: string | null;
  messageId: string | null;
}

export interface ProposalAudit {
  actorEmail: string;
  action: string;
  metadata: Record<string, unknown>;
}

export type InsertProposalResult =
  | { kind: 'created'; id: string }
  | { kind: 'cap'; pending: number }
  | { kind: 'duplicate'; id: string };

const listColumns = {
  id: orgConfigProposals.id,
  file: orgConfigProposals.file,
  baseVersion: orgConfigProposals.baseVersion,
  summary: orgConfigProposals.summary,
  rationale: orgConfigProposals.rationale,
  status: orgConfigProposals.status,
  createdByEmail: profiles.email,
  sessionId: orgConfigProposals.sessionId,
  messageId: orgConfigProposals.messageId,
  createdAt: orgConfigProposals.createdAt,
  decidedBy: orgConfigProposals.decidedBy,
  decidedAt: orgConfigProposals.decidedAt,
};

/**
 * Stores the proposal as pending with its audit row, unless the org already
 * has `cap` pending, or a pending one with the same file and content. Checked
 * under a per-org lock, so two proposals at once can't both pass the cap.
 */
export async function insertProposal(orgId: string, row: NewOrgConfigProposal, audit: ProposalAudit, cap: number): Promise<InsertProposalResult> {
  return db.transaction(async (tx) => {
    await tx.execute(sql`SELECT pg_advisory_xact_lock(hashtext(${`query-new:org-config-proposals:${orgId}`}))`);
    const [{ pending }] = await tx
      .select({ pending: count() })
      .from(orgConfigProposals)
      .where(and(eq(orgConfigProposals.orgId, orgId), eq(orgConfigProposals.status, 'pending')));
    if (pending >= cap) return { kind: 'cap', pending };
    const [same] = await tx
      .select({ id: orgConfigProposals.id })
      .from(orgConfigProposals)
      .where(
        and(
          eq(orgConfigProposals.orgId, orgId),
          eq(orgConfigProposals.status, 'pending'),
          eq(orgConfigProposals.file, row.file),
          eq(orgConfigProposals.proposedContent, row.proposedContent),
        ),
      )
      .limit(1);
    if (same) return { kind: 'duplicate', id: same.id };
    const [created] = await tx.insert(orgConfigProposals).values({ ...row, orgId }).returning({ id: orgConfigProposals.id });
    await tx.insert(auditEvents).values({
      orgId,
      actorEmail: audit.actorEmail,
      action: audit.action,
      target: row.file,
      metadata: { ...audit.metadata, proposalId: created.id },
    });
    return { kind: 'created', id: created.id };
  });
}

/** The org's proposal, or null when there is none (or it is another org's). */
export async function getProposal(orgId: string, id: string): Promise<OrgConfigProposalRow | null> {
  const [row] = await db
    .select()
    .from(orgConfigProposals)
    .where(and(eq(orgConfigProposals.orgId, orgId), eq(orgConfigProposals.id, id)));
  return row ?? null;
}

/** The proposal with its proposer's email, for the review page. */
export async function getProposalListItem(orgId: string, id: string): Promise<OrgConfigProposalListItem | null> {
  const [row] = await db
    .select(listColumns)
    .from(orgConfigProposals)
    .leftJoin(profiles, eq(profiles.id, orgConfigProposals.createdByUserId))
    .where(and(eq(orgConfigProposals.orgId, orgId), eq(orgConfigProposals.id, id)));
  return row ?? null;
}

/** The org's pending proposals, newest first. */
export async function listPendingProposals(orgId: string): Promise<OrgConfigProposalListItem[]> {
  return db
    .select(listColumns)
    .from(orgConfigProposals)
    .leftJoin(profiles, eq(profiles.id, orgConfigProposals.createdByUserId))
    .where(and(eq(orgConfigProposals.orgId, orgId), eq(orgConfigProposals.status, 'pending')))
    .orderBy(desc(orgConfigProposals.createdAt));
}

/**
 * Moves a pending proposal to `status`; false (nothing written) when it isn't
 * pending any more, so of two decisions racing only one lands.
 */
export async function markProposalDecided(
  tx: OrgConfigTx,
  orgId: string,
  id: string,
  status: Exclude<OrgConfigProposalStatus, 'pending'>,
  decidedBy: string,
): Promise<boolean> {
  const updated = await tx
    .update(orgConfigProposals)
    .set({ status, decidedBy, decidedAt: new Date() })
    .where(and(eq(orgConfigProposals.orgId, orgId), eq(orgConfigProposals.id, id), eq(orgConfigProposals.status, 'pending')))
    .returning({ id: orgConfigProposals.id });
  return updated.length > 0;
}

/** markProposalDecided with its audit row, in one transaction: false when it wasn't pending. */
export async function decideProposal(
  orgId: string,
  id: string,
  status: Exclude<OrgConfigProposalStatus, 'pending' | 'accepted'>,
  audit: ProposalAudit & { target: string },
): Promise<boolean> {
  return db.transaction(async (tx) => {
    if (!(await markProposalDecided(tx, orgId, id, status, audit.actorEmail))) return false;
    await tx.insert(auditEvents).values({ orgId, actorEmail: audit.actorEmail, action: audit.action, target: audit.target, metadata: audit.metadata });
    return true;
  });
}

/** In-app notifications for `userIds`, each opening `link`. */
export async function insertProposalNotifications(orgId: string, userIds: string[], title: string, body: string, link: string): Promise<void> {
  if (userIds.length === 0) return;
  await db.insert(notifications).values(userIds.map((userId) => ({ orgId, userId, type: 'config_proposal', title, body, link })));
}

/** The chat a run belongs to: its session and the message that started it. */
export async function runChat(orgId: string, runId: string): Promise<{ sessionId: string | null; messageId: string | null }> {
  const [row] = await db
    .select({ sessionId: runs.sessionId, messageId: runs.messageId })
    .from(runs)
    .where(and(eq(runs.orgId, orgId), eq(runs.id, runId)));
  return { sessionId: row?.sessionId ?? null, messageId: row?.messageId ?? null };
}

/** The email of a profile, or null. */
export async function profileEmail(profileId: string): Promise<string | null> {
  const [row] = await db.select({ email: profiles.email }).from(profiles).where(eq(profiles.id, profileId));
  return row?.email ?? null;
}
