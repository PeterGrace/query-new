import { acceptOrgInvite } from '@/lib/roles/org-members';
import { respondToInvite } from '../respond';

// Join another org from the app, as signing in would. Switching to it is the
// switcher's separate POST /api/orgs/active, if the user chooses to.
export async function POST(_request: Request, { params }: { params: Promise<{ id: string }> }) {
  return respondToInvite(params, async (email, id) => ({ joined: await acceptOrgInvite(email, id) }));
}
