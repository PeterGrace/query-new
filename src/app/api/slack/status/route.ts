import { NextResponse } from 'next/server';
import { getAuthenticatedUser } from '@/lib/db/helpers';
import { resolveOrgId } from '@/lib/orgs/context';
import { getDataTeamChannel, getSlackCredentials } from '@/lib/slack/credentials';

export async function GET() {
  const user = await getAuthenticatedUser();
  if (!user) {
    return NextResponse.json({ error: 'Unauthorized' }, { status: 401 });
  }

  // The org's own Slack app: an org without one has no Slack, so the UI hides it.
  const orgId = await resolveOrgId(user);
  const credentials = await getSlackCredentials(orgId);
  const dataTeamChannel = await getDataTeamChannel(orgId);
  return NextResponse.json({
    configured: !!(credentials?.botToken && credentials.signingSecret),
    // The channel "Ask the data team" posts to (share-events), by name; null hides the button.
    dataTeam: dataTeamChannel && { name: dataTeamChannel.name },
  });
}
