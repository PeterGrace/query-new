import { getSlackCredentials } from './credentials';

/** How long an org's Slack names are reused before users.list is read again. */
export const SLACK_NAMES_TTL_MS = 10 * 60_000;

interface UsersListResponse {
  ok: boolean;
  error?: string;
  members?: {
    deleted?: boolean;
    is_bot?: boolean;
    real_name?: string;
    profile?: { email?: string; display_name?: string; real_name?: string };
  }[];
  response_metadata?: { next_cursor?: string };
}

const cache = new Map<string, { at: number; names: Promise<Map<string, string>> }>();

/**
 * The names people go by in the org's own Slack workspace, by email
 * (lowercased), from users.list (needs users:read.email, as the email lookup
 * for DMs does). Only labels and matches people the app already knows by
 * email: who may be mentioned is decided elsewhere. Cached per org for
 * SLACK_NAMES_TTL_MS; empty for an org without Slack, or when Slack fails.
 */
export async function getSlackNamesByEmail(orgId: string, now: number = Date.now()): Promise<Map<string, string>> {
  const hit = cache.get(orgId);
  if (hit && now - hit.at < SLACK_NAMES_TTL_MS) return hit.names;
  const entry = {
    at: now,
    names: readNames(orgId).catch((err) => {
      console.error('[slack] could not read the workspace names (non-fatal):', err);
      // Not kept: the next call tries again.
      if (cache.get(orgId) === entry) cache.delete(orgId);
      return new Map<string, string>();
    }),
  };
  cache.set(orgId, entry);
  return entry.names;
}

async function readNames(orgId: string): Promise<Map<string, string>> {
  const names = new Map<string, string>();
  const token = (await getSlackCredentials(orgId))?.botToken;
  if (!token) return names;
  let cursor: string | undefined;
  do {
    const url = new URL('https://slack.com/api/users.list');
    url.searchParams.set('limit', '200');
    if (cursor) url.searchParams.set('cursor', cursor);
    const res = await fetch(url, { headers: { Authorization: `Bearer ${token}` } });
    const data = (await res.json()) as UsersListResponse;
    if (!data.ok) throw new Error(`users.list: ${data.error ?? res.status}`);
    for (const member of data.members ?? []) {
      const email = member.profile?.email?.toLowerCase();
      const name = member.profile?.display_name || member.profile?.real_name || member.real_name;
      if (!email || !name || member.deleted || member.is_bot) continue;
      names.set(email, name);
    }
    cursor = data.response_metadata?.next_cursor || undefined;
  } while (cursor);
  return names;
}
