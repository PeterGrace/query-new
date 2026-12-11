import { and, eq } from 'drizzle-orm';
import type { db } from '@/lib/db';
import { runWithOrg } from '@/lib/db/org-context';
import { auditEvents, orgInvites } from '@/lib/db/schema';

type Tx = Parameters<Parameters<typeof db.transaction>[0]>[0];

export type IssuerLoss = 'issuer_removed' | 'issuer_demoted' | 'issuer_disabled';

/**
 * Revokes the pending adds `issuerId` issued, in `orgId` or (null) in every
 * org, and audits each as `user.add_revoke` in its own org with why, so a
 * pending-to-revoked change is explained. Callers hold the role lock.
 */
export async function revokeIssuedAdds(tx: Tx, issuerId: string, orgId: string | null, actorEmail: string, reason: IssuerLoss): Promise<void> {
  const revoked = await tx
    .update(orgInvites)
    .set({ status: 'revoked' })
    // org-scope: `orgId` when given; otherwise every org the issuer's authority covered.
    .where(and(...(orgId ? [eq(orgInvites.orgId, orgId)] : []), eq(orgInvites.invitedBy, issuerId), eq(orgInvites.status, 'pending')))
    .returning({ orgId: orgInvites.orgId, email: orgInvites.email, role: orgInvites.role });
  for (const add of revoked) {
    // Each row is audited in its own org (DB_RLS).
    await runWithOrg(add.orgId, () =>
      tx.insert(auditEvents).values({ orgId: add.orgId, actorEmail, action: 'user.add_revoke', target: add.email, metadata: { role: add.role, reason } }),
    );
  }
}
