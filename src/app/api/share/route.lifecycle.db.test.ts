import { NextRequest } from 'next/server';
import { afterAll, beforeAll, describe, expect, it, vi } from 'vitest';

let authenticatedId: string | null = null;
let currentOrg = '';
vi.mock('@/lib/db/helpers', () => ({ getAuthenticatedUser: async () => authenticatedId ? { id: authenticatedId } : null }));
vi.mock('@/lib/orgs/context', () => ({ resolveOrgId: async () => currentOrg }));
vi.mock('@/lib/audit', () => ({ recordUserAuditEvent: async () => {} }));
vi.mock('@/lib/sessions/access', () => ({ getSessionAccess: async () => ({ canView: false }) }));

/** Migrated, disposable Postgres only: SHARE_LINK_DB_TESTS=1 and DATABASE_URL. */
describe.runIf(process.env.SHARE_LINK_DB_TESTS === '1')('share links across account lifecycles', async () => {
  const { db, getPool, getLockPool } = await import('@/lib/db');
  const { and, eq, inArray } = await import('drizzle-orm');
  const { auditEvents, messages, organizations, orgMemberships, pendingAuditRewrites, profiles, sessions, shareLinks, SINGLE_ORG_ID } = await import('@/lib/db/schema');
  const { GET, POST } = await import('./route');
  const { removeMember } = await import('@/lib/roles/members');
  const { removeOrgMember } = await import('@/lib/roles/org-members');
  const { changeUserAccess } = await import('@/lib/roles/manage');
  const { deleteOwnAccount } = await import('@/lib/roles/account-deletion');
  const { canViewCommentTarget } = await import('@/lib/sessions/comment-target');

  const run = crypto.randomUUID().slice(0, 8);
  const users: string[] = [];
  const sessionIds: string[] = [];
  let owner = '';
  let successor = '';
  let otherOrg = '';
  let commenter = '';
  let deletedUserId = '';
  const email = (tag: string) => `share-lifecycle-${tag}-${run}@example.test`;

  async function profile(tag: string, role: 'owner' | 'member', orgId = SINGLE_ORG_ID) {
    const [{ id }] = await db.insert(profiles).values({ email: email(tag), role, activeOrgId: orgId }).returning({ id: profiles.id });
    users.push(id);
    if (orgId !== SINGLE_ORG_ID) await db.insert(orgMemberships).values({ orgId, profileId: id, role });
    return id;
  }

  async function link(tag: string, creator: string, orgId = SINGLE_ORG_ID) {
    const [{ id: sessionId }] = await db.insert(sessions).values({ orgId, userId: creator, title: tag }).returning({ id: sessions.id });
    sessionIds.push(sessionId);
    authenticatedId = creator;
    currentOrg = orgId;
    const response = await POST(new NextRequest('http://localhost/api/share', { method: 'POST', body: JSON.stringify({ sessionId }) }));
    expect(response.status).toBe(201);
    const { shareLink } = await response.json();
    authenticatedId = null;
    return { sessionId, shareId: shareLink.id as string };
  }

  async function assertClosed(sessionId: string, shareId: string, successorId: string) {
    const [{ id: messageId }] = await db.insert(messages).values({ sessionId, role: 'user', content: 'post-removal', createdByUserId: successorId }).returning({ id: messages.id });
    expect((await db.select({ userId: sessions.userId }).from(sessions).where(eq(sessions.id, sessionId)))[0].userId).toBe(successorId);
    expect((await GET(new NextRequest(`http://localhost/api/share?id=${shareId}`))).status).toBe(404);
    expect(await canViewCommentTarget({ messageId, shareId }, commenter, otherOrg)).toBe(false);
    expect((await db.select({ isActive: shareLinks.isActive }).from(shareLinks).where(eq(shareLinks.id, shareId)))[0].isActive).toBe(false);
  }

  beforeAll(async () => {
    owner = await profile('owner', 'owner');
    successor = await profile('successor', 'member');
    [{ id: otherOrg }] = await db.insert(organizations).values({ slug: `share-lifecycle-${run}`, name: 'Share lifecycle' }).returning({ id: organizations.id });
    await db.insert(orgMemberships).values([{ orgId: otherOrg, profileId: owner, role: 'owner' }, { orgId: otherOrg, profileId: successor, role: 'member' }]);
    commenter = await profile('commenter', 'member');
  });

  afterAll(async () => {
    authenticatedId = null;
    for (const id of sessionIds) await db.delete(sessions).where(eq(sessions.id, id));
    if (otherOrg) {
      await db.delete(auditEvents).where(eq(auditEvents.orgId, otherOrg));
      await db.delete(orgMemberships).where(eq(orgMemberships.orgId, otherOrg));
      await db.delete(organizations).where(eq(organizations.id, otherOrg));
    }
    await db.delete(auditEvents).where(and(eq(auditEvents.actorEmail, email('owner')), inArray(auditEvents.target, [email('removed'), email('disabled')])));
    if (deletedUserId) {
      await db.delete(pendingAuditRewrites).where(eq(pendingAuditRewrites.profileId, deletedUserId));
      await db.delete(auditEvents).where(eq(auditEvents.actorEmail, `deleted-user:${deletedUserId}`));
    }
    for (const id of users) await db.delete(profiles).where(eq(profiles.id, id));
    await getPool().end();
    await getLockPool().end();
  });

  it('revokes deployment removal links after handover', async () => {
    const creator = await profile('removed', 'member');
    const { sessionId, shareId } = await link('removed', creator);
    await removeMember(email('owner'), creator, successor, SINGLE_ORG_ID);
    await assertClosed(sessionId, shareId, successor);
  });

  it('revokes only the removed org links while preserving another org link', async () => {
    const creator = await profile('other-member', 'member');
    await db.insert(orgMemberships).values({ orgId: otherOrg, profileId: creator, role: 'member' });
    const affected = await link('other', creator, otherOrg);
    const retained = await link('deployment', creator);
    await removeOrgMember(email('owner'), creator, successor, otherOrg);
    await assertClosed(affected.sessionId, affected.shareId, successor);
    expect((await db.select({ isActive: shareLinks.isActive }).from(shareLinks).where(eq(shareLinks.id, retained.shareId)))[0].isActive).toBe(true);
    expect((await GET(new NextRequest(`http://localhost/api/share?id=${retained.shareId}`))).status).toBe(200);
  });

  it('revokes links when disabled, without restoring them on enable', async () => {
    const creator = await profile('disabled', 'member');
    const { shareId } = await link('disabled', creator);
    await changeUserAccess(email('owner'), creator, { disabled: true }, SINGLE_ORG_ID);
    expect((await GET(new NextRequest(`http://localhost/api/share?id=${shareId}`))).status).toBe(404);
    await changeUserAccess(email('owner'), creator, { disabled: false }, SINGLE_ORG_ID);
    expect((await db.select({ isActive: shareLinks.isActive }).from(shareLinks).where(eq(shareLinks.id, shareId)))[0].isActive).toBe(false);
    expect((await GET(new NextRequest(`http://localhost/api/share?id=${shareId}`))).status).toBe(404);
  });

  it('revokes links when the creator deletes their account', async () => {
    const creator = await profile('deleted', 'member');
    deletedUserId = creator;
    const { sessionId, shareId } = await link('deleted', creator);
    const result = await deleteOwnAccount({ profileId: creator, email: email('deleted'), confirmEmail: email('deleted') });
    expect(result.reassigned).toEqual([expect.objectContaining({ orgId: SINGLE_ORG_ID, counts: expect.objectContaining({ sessions: 1 }) })]);
    const [{ userId }] = await db.select({ userId: sessions.userId }).from(sessions).where(eq(sessions.id, sessionId));
    expect(userId).not.toBe(creator);
    await assertClosed(sessionId, shareId, userId);
  });

  it('rejects legacy active links after ownership transfer or creator disable', async () => {
    const creator = await profile('legacy', 'member');
    const { sessionId, shareId } = await link('legacy', creator);
    await db.update(sessions).set({ userId: successor }).where(eq(sessions.id, sessionId));
    const [{ id: messageId }] = await db.insert(messages).values({ sessionId, role: 'user', content: 'post-removal' }).returning({ id: messages.id });
    expect((await GET(new NextRequest(`http://localhost/api/share?id=${shareId}`))).status).toBe(404);
    expect(await canViewCommentTarget({ messageId, shareId }, commenter, otherOrg)).toBe(false);
    await db.update(sessions).set({ userId: creator }).where(eq(sessions.id, sessionId));
    await db.update(profiles).set({ disabledAt: new Date() }).where(eq(profiles.id, creator));
    expect((await GET(new NextRequest(`http://localhost/api/share?id=${shareId}`))).status).toBe(404);
    expect(await canViewCommentTarget({ messageId, shareId }, commenter, otherOrg)).toBe(false);
  });
});
