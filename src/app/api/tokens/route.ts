import { NextRequest, NextResponse } from 'next/server';
import { recordUserAuditEvent } from '@/lib/audit';
import { isActingAsSomeoneElse } from '@/lib/auth/acting-as';
import { getAuthenticatedUser } from '@/lib/db/helpers';
import { resolveOrgId } from '@/lib/orgs/context';
import { canManageTokens } from '@/lib/mcp-server/access';
import { createToken, listTokens, TokenLimitError } from '@/lib/mcp-server/tokens';

const MAX_NAME_LENGTH = 60;

export async function GET() {
  const user = await getAuthenticatedUser();
  if (!user) return NextResponse.json({ error: 'Unauthorized' }, { status: 401 });

  // Listing stays open regardless of the rollout flag so a user who was issued
  // a token during beta can still see and revoke it after the flag narrows.
  const orgId = await resolveOrgId(user);
  const tokens = await listTokens(user.id, orgId);
  return NextResponse.json({ tokens, can_create: await canManageTokens(user.email, orgId) });
}

export async function POST(request: NextRequest) {
  const user = await getAuthenticatedUser();
  if (!user) return NextResponse.json({ error: 'Unauthorized' }, { status: 401 });
  // The token would outlive the impersonation and act as the member afterwards.
  if (isActingAsSomeoneElse(user)) {
    return NextResponse.json({ error: 'MCP tokens cannot be created while acting as another user' }, { status: 403 });
  }

  const orgId = await resolveOrgId(user);
  if (!(await canManageTokens(user.email, orgId))) {
    return NextResponse.json(
      { error: 'MCP tokens are not enabled for your account yet.' },
      { status: 403 },
    );
  }

  const body = await request.json().catch(() => ({}));
  const name = typeof body.name === 'string' ? body.name.trim() : '';

  if (!name) {
    return NextResponse.json({ error: 'A token name is required' }, { status: 400 });
  }
  if (name.length > MAX_NAME_LENGTH) {
    return NextResponse.json({ error: `Name must be ${MAX_NAME_LENGTH} characters or fewer` }, { status: 400 });
  }

  try {
    const created = await createToken(user.id, orgId, name);
    await recordUserAuditEvent(user, { orgId, action: 'api_token.create', target: created.id, metadata: { name: created.name } });
    // `token` is present in this response and nowhere else, ever.
    return NextResponse.json({ token: created }, { status: 201 });
  } catch (err) {
    if (err instanceof TokenLimitError) {
      return NextResponse.json({ error: err.message }, { status: 409 });
    }
    throw err;
  }
}
