import { declineOrgInvite } from '@/lib/roles/org-members';
import { respondToInvite } from '../respond';

// Turn down an add to another org.
export async function POST(_request: Request, { params }: { params: Promise<{ id: string }> }) {
  return respondToInvite(params, async (email, id) => {
    await declineOrgInvite(email, id);
    return { ok: true };
  });
}
