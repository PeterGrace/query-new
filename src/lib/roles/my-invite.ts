// No imports: the server (./org-members.ts) and the client (src/components/orgs/types.ts) share it.

/** An open add to another org, as its invitee sees it in the org switcher. */
export interface MyInvite {
  id: string;
  orgId: string;
  orgName: string;
  role: 'owner' | 'admin' | 'member';
  expiresAt: string | null;
}
