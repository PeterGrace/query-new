import { createHash } from 'node:crypto';
import { and, eq, isNull, lte, sql } from 'drizzle-orm';
import { z } from 'zod';
import { invalidateProfileAccessCache } from '@/lib/admin';
import { db } from '@/lib/db';
import { runCrossOrg } from '@/lib/db/org-context';
import { PROFILE_ACCESS_CHANNEL } from '@/lib/db/pg-notify';
import { apiTokens, auditEvents, orgInvites, orgMemberships, organizations, profiles, sessions, shareLinks, SINGLE_ORG_ID, PROFILE_ROLES } from '@/lib/db/schema';
import { ROLE_LOCK_KEY } from '@/lib/roles/bootstrap';
import type { ExportedEvent } from './reapply-deletions';

// Enables and accepted re-adds are needed for last-event-wins. Neither revives
// tokens: recovery conservatively revokes every restored token of that user.
// Run with traffic blocked; issue replacement credentials only after replay.
export const ACCESS_ACTIONS = ['user.disable', 'user.enable', 'user.remove', 'user.add_accept', 'user.add_revoke', 'user.role_change', 'api_token.revoke', 'share_link.revoke'] as const;
const uuid = z.string().regex(/^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i);
const role = z.enum(PROFILE_ROLES);

export function validateAccessEvent(e: ExportedEvent): void {
  // The UI export has no org column: an unbound CSV could be a tenant log replayed as deployment-wide.
  if (!e.orgId) throw new Error(`${e.action}: export is not bound to an org; pass <org-id>=<file.csv> (the deployment org id for its own log) or JSON lines with org_id`);
  uuid.parse(e.orgId);
  if (e.action === 'api_token.revoke' || e.action === 'share_link.revoke') {
    if (!uuid.safeParse(e.target).success) throw new Error(`${e.action}: missing or invalid target id`);
  } else if (!z.string().email().safeParse(e.target).success && !uuid.safeParse(e.target).success && !/^deleted-user:[0-9a-f-]{36}$/i.test(e.target ?? '')) {
    throw new Error(`${e.action}: missing user email or profile id`);
  }
  if (e.action === 'share_link.revoke' && !/^[0-9a-f]{12}$/.test(String(e.metadata?.linkDigest ?? ''))) throw new Error('share_link.revoke: missing or invalid linkDigest');
  if (e.action === 'user.role_change' && !role.safeParse(e.metadata?.to).success) throw new Error('user.role_change: missing or invalid role');
  if (e.action === 'user.add_accept' && !role.safeParse(e.metadata?.role).success) throw new Error('user.add_accept: missing or invalid role');
  if ((e.action === 'user.disable' || e.action === 'user.enable') && e.orgId && e.orgId !== SINGLE_ORG_ID) throw new Error(`${e.action}: must be from the deployment org`);
}

/** Recovery is operator-authorized; do not re-run interactive actor/last-owner checks on stale state. */
export async function reapplyAccess(e: ExportedEvent, apply: boolean): Promise<string> {
  validateAccessEvent(e);
  if (!apply) return `would re-apply ${e.action} at ${e.createdAt.toISOString()}`;
  const orgId = e.orgId ?? SINGLE_ORG_ID;
  const global = orgId === SINGLE_ORG_ID || e.metadata?.deploymentWide === true;
  const result = await runCrossOrg('post-restore access replay: deployment actions revoke account-wide; each tenant action is scoped to its exported org', () => db.transaction(async (tx) => {
    await tx.execute(sql`SELECT pg_advisory_xact_lock(hashtext(${ROLE_LOCK_KEY}))`);
    const finish = async (message: string) => {
      await tx.insert(auditEvents).values({ orgId, actorEmail: 'system:deletion-reapply', action: 'access.reapply', target: e.action === 'share_link.revoke' ? e.target : null, metadata: { action: e.action, at: e.createdAt.toISOString(), reapplied: true } });
      await tx.execute(sql`SELECT pg_notify(${PROFILE_ACCESS_CHANNEL}, '')`);
      return message;
    };
    const [org] = await tx.select({ id: organizations.id }).from(organizations).where(eq(organizations.id, orgId)).limit(1);
    if (!org) return 'nothing to do: no such org in this database';
    if (e.action === 'api_token.revoke') {
      const [token] = await tx.select({ id: apiTokens.id }).from(apiTokens).where(and(eq(apiTokens.id, e.target!), eq(apiTokens.orgId, orgId))).limit(1);
      if (!token) return 'nothing to do: token not in the restored database';
      await tx.update(apiTokens).set({ revokedAt: e.createdAt }).where(and(eq(apiTokens.id, e.target!), eq(apiTokens.orgId, orgId), isNull(apiTokens.revokedAt)));
    } else if (e.action === 'share_link.revoke') {
      const links = await tx.select({ id: shareLinks.id }).from(shareLinks).innerJoin(sessions, eq(sessions.id, shareLinks.sessionId))
        .where(and(eq(shareLinks.sessionId, e.target!), eq(sessions.orgId, orgId)));
      const matches = links.filter((link) => createHash('sha256').update(link.id).digest('hex').slice(0, 12) === e.metadata!.linkDigest);
      if (matches.length === 0) return 'nothing to do: link not in the restored database';
      for (const link of matches) {
        await tx.update(shareLinks).set({ isActive: false }).where(and(eq(shareLinks.id, link.id), eq(shareLinks.sessionId, e.target!)));
      }
    } else if (e.action === 'user.add_revoke') {
      await tx.update(orgInvites).set({ status: 'revoked' }).where(and(eq(orgInvites.orgId, orgId), eq(orgInvites.email, e.target!), eq(orgInvites.status, 'pending'), lte(orgInvites.createdAt, e.createdAt)));
    } else {
      const target = e.target!;
      const id = target.startsWith('deleted-user:') ? target.slice('deleted-user:'.length) : target;
      const [profile] = await tx.select({ id: profiles.id, email: profiles.email, deletedAt: profiles.deletedAt, removedAt: profiles.removedAt, disabledAt: profiles.disabledAt }).from(profiles)
        .where(uuid.safeParse(id).success ? eq(profiles.id, id) : eq(profiles.email, target.trim().toLowerCase())).limit(1);
      if (!profile) {
        // The account may be gone from the backup while its pending invite is not: revoke it so a removed user cannot accept it.
        if (e.action === 'user.remove' && !uuid.safeParse(id).success) {
          await tx.update(orgInvites).set({ status: 'revoked' }).where(and(eq(orgInvites.orgId, global ? SINGLE_ORG_ID : orgId), eq(orgInvites.email, target.trim().toLowerCase()), eq(orgInvites.status, 'pending'), lte(orgInvites.createdAt, e.createdAt)));
          return finish('re-applied user.remove: no such account in this database; revoked its pending invites');
        }
        return 'nothing to do: no such account in this database';
      }
      if (profile.deletedAt) return 'nothing to do: account already deleted';
      // A later tenant event cannot undo a deployment-wide removal. A deployment
      // enable likewise does not re-add an account that was removed.
      if (profile.removedAt && e.action !== 'user.remove' && e.action !== 'user.disable' && (e.action !== 'user.add_accept' || orgId !== SINGLE_ORG_ID)) {
        return 'nothing to do: account removed';
      }
      // Only a disable that precedes the acceptance blocks it; the restored row holds the latest disable, which may come later.
      if (e.action === 'user.add_accept' && profile.disabledAt && profile.disabledAt.getTime() <= e.createdAt.getTime() && !profile.removedAt) {
        return 'nothing to do: account disabled';
      }
      const email = profile.email ?? target;
      if (e.action === 'user.disable' || e.action === 'user.remove') {
        // org-scope: deployment disable/removal revokes this account's tokens in every org.
        await tx.update(apiTokens).set({ revokedAt: e.createdAt }).where(and(eq(apiTokens.userId, profile.id), global ? undefined : eq(apiTokens.orgId, orgId), isNull(apiTokens.revokedAt)));
        // Like the live disable/removal: a later replayed enable or re-add must not revive the account's public links.
        await tx.update(shareLinks).set({ isActive: false }).where(and(
          eq(shareLinks.createdBy, profile.id),
          global ? undefined : sql`${shareLinks.sessionId} in (select ${sessions.id} from ${sessions} where ${sessions.orgId} = ${orgId})`,
        ));
      }
      if (e.action === 'user.disable') {
        await tx.update(profiles).set({ disabledAt: e.createdAt }).where(eq(profiles.id, profile.id));
      } else if (e.action === 'user.enable') {
        await tx.update(profiles).set({ disabledAt: null }).where(eq(profiles.id, profile.id));
      } else if (e.action === 'user.remove') {
        if (global) await tx.update(profiles).set({ role: 'member', disabledAt: profile.disabledAt ?? e.createdAt, removedAt: e.createdAt }).where(eq(profiles.id, profile.id));
        // org-scope: deployment removal deletes every membership; tenant removal deletes only its own.
        await tx.delete(orgMemberships).where(and(eq(orgMemberships.profileId, profile.id), global ? undefined : eq(orgMemberships.orgId, orgId), lte(orgMemberships.createdAt, e.createdAt)));
        await tx.update(orgInvites).set({ status: 'revoked' }).where(and(eq(orgInvites.orgId, global ? SINGLE_ORG_ID : orgId), eq(orgInvites.email, email), eq(orgInvites.status, 'pending'), lte(orgInvites.createdAt, e.createdAt)));
      } else if (e.action === 'user.role_change' || e.action === 'user.add_accept') {
        const nextRole = role.parse(e.metadata?.[e.action === 'user.role_change' ? 'to' : 'role']);
        if (e.action === 'user.add_accept') {
          await tx.update(orgInvites).set({ status: 'accepted', acceptedAt: e.createdAt }).where(and(eq(orgInvites.orgId, orgId), eq(orgInvites.email, email), eq(orgInvites.status, 'pending'), lte(orgInvites.createdAt, e.createdAt)));
        }
        if (orgId === SINGLE_ORG_ID) {
          await tx.update(profiles).set({ role: nextRole, ...(e.action === 'user.add_accept' ? { disabledAt: null, removedAt: null } : {}) }).where(eq(profiles.id, profile.id));
        } else if (e.action === 'user.add_accept') {
          // Keep the event time so a later replayed removal's created_at bound still matches this row.
          await tx.insert(orgMemberships).values({ orgId, profileId: profile.id, role: nextRole, createdAt: e.createdAt })
            .onConflictDoUpdate({ target: [orgMemberships.orgId, orgMemberships.profileId], set: { role: nextRole } });
        } else {
          await tx.update(orgMemberships).set({ role: nextRole }).where(and(eq(orgMemberships.orgId, orgId), eq(orgMemberships.profileId, profile.id)));
        }
      }
    }
    return finish(`re-applied ${e.action}`);
  }));
  invalidateProfileAccessCache();
  return result;
}
