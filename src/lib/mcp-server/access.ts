import { isAdmin } from '@/lib/admin';

/**
 * Who can mint MCP tokens, driving the RFC §10 rollout without a code change
 * per phase:
 *
 *   off   — nobody (kill switch)
 *   admin — admins only (phase 1, data-team alpha)
 *   all   — every signed-in user (phase 3, GA). Default.
 *
 * This gates token *creation* only. Tokens already issued keep working if the
 * flag narrows, so setting it back to `admin` doesn't break a beta user
 * mid-conversation — revoke the token to do that.
 */
export type TokenAccessMode = 'off' | 'admin' | 'all';

export function getTokenAccessMode(): TokenAccessMode {
  const raw = (process.env.MCP_TOKEN_ACCESS || 'all').toLowerCase();
  return raw === 'off' || raw === 'admin' ? raw : 'all';
}

export async function canManageTokens(email: string | null | undefined, orgId: string): Promise<boolean> {
  const mode = getTokenAccessMode();
  if (mode === 'off') return false;
  if (mode === 'all') return true;
  return Boolean(email && (await isAdmin(email, orgId)));
}
