import { NextResponse } from 'next/server';
import { cappedFetch } from '@/lib/agent/tools/mcp-tools';
import { getAuthenticatedUser } from '@/lib/db/helpers';
import { resolveOrgId } from '@/lib/orgs/context';
import { getSlackCredentials } from '@/lib/slack/credentials';

interface SlackUser {
  id: string;
  real_name?: string;
  is_bot: boolean;
  deleted: boolean;
  profile?: { display_name?: string; real_name?: string };
}

interface UsersListResponse {
  ok: boolean;
  members?: SlackUser[];
  error?: string;
  response_metadata?: { next_cursor?: string };
}

/** Pages of users.list read at most (200 users each); past that the list is what was read. */
const MAX_PAGES = 50;

export async function GET() {
  const user = await getAuthenticatedUser();
  if (!user) {
    return NextResponse.json({ error: 'Unauthorized' }, { status: 401 });
  }

  // The org's own Slack app; an org without one answers as unconfigured.
  const token = (await getSlackCredentials(await resolveOrgId(user)))?.botToken;
  if (!token) {
    return NextResponse.json({ error: 'Slack not configured' }, { status: 503 });
  }

  const users: { id: string; name: string }[] = [];
  let cursor: string | undefined;
  let pages = 0;

  try {
    do {
      if (pages++ === MAX_PAGES) {
        console.warn(`[slack] users.list still had more after ${MAX_PAGES} pages; listing the first ${users.length} users`);
        break;
      }
      const url = new URL('https://slack.com/api/users.list');
      url.searchParams.set('limit', '200');
      if (cursor) url.searchParams.set('cursor', cursor);

      // Slack's answer is read whole: past MAX_RESPONSE_BYTES the read errors instead.
      const res = await cappedFetch(fetch)(url.toString(), {
        headers: { Authorization: `Bearer ${token}` },
      });
      const data = (await res.json()) as UsersListResponse;

      if (!data.ok) {
        return NextResponse.json({ error: data.error ?? 'Slack API error' }, { status: 502 });
      }

      for (const member of data.members ?? []) {
        if (member.is_bot || member.deleted) continue;
        const name =
          member.profile?.display_name ||
          member.profile?.real_name ||
          member.real_name ||
          member.id;
        users.push({ id: member.id, name });
      }

      cursor = data.response_metadata?.next_cursor || undefined;
    } while (cursor);

    users.sort((a, b) => a.name.localeCompare(b.name));
    return NextResponse.json({ users });
  } catch (err) {
    console.error('[slack] users fetch failed:', err);
    return NextResponse.json({ error: 'Failed to fetch users' }, { status: 500 });
  }
}
