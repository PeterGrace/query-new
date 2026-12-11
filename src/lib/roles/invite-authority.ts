import { sql } from 'drizzle-orm';
import { orgInvites, orgMemberships, profiles, SINGLE_ORG_ID } from '@/lib/db/schema';

// Correlated with the invite being accepted. Callers hold ROLE_LOCK_KEY so
// removal, disabling and demotion cannot race the authority check. An owner-role
// add additionally needs an issuer who is still an owner, as checkPreAdd requires.
export const inviteIssuerIsAdmin = sql`EXISTS (
  SELECT 1 FROM ${profiles}
  WHERE ${profiles.id} = ${orgInvites.invitedBy}
    AND ${profiles.disabledAt} IS NULL AND ${profiles.removedAt} IS NULL
    AND (
      (${orgInvites.orgId} = ${SINGLE_ORG_ID} AND ${profiles.role} IN ('admin', 'owner')
        AND (${orgInvites.role} <> 'owner' OR ${profiles.role} = 'owner'))
      OR (${orgInvites.orgId} <> ${SINGLE_ORG_ID} AND EXISTS (
        SELECT 1 FROM ${orgMemberships}
        WHERE ${orgMemberships.orgId} = ${orgInvites.orgId}
          AND ${orgMemberships.profileId} = ${profiles.id}
          AND ${orgMemberships.role} IN ('admin', 'owner')
          AND (${orgInvites.role} <> 'owner' OR ${orgMemberships.role} = 'owner')
      ))
    )
)`;
