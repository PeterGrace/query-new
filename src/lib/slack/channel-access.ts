import type { SlackClient } from './client';
import { getSlackClient } from './credentials';

export interface SlackChannelRefusal {
  status: 403 | 502 | 503;
  error: string;
}

/**
 * Why the org's bot may not post to `channelIds` for the user with `email`,
 * or null when it may: the user's Slack account (looked up by that email) is
 * in every one of them, as a share requires (POST /api/share-events). The bot
 * can post to any channel it is in, so without this a member could send
 * output into private or shared channels they can't read. No channels: null,
 * without asking Slack.
 */
export async function slackChannelRefusal(orgId: string, email: string, channelIds: readonly string[]): Promise<SlackChannelRefusal | null> {
  const wanted = [...new Set(channelIds)];
  if (wanted.length === 0) return null;

  const slack = await getSlackClient(orgId);
  if (!slack) return { status: 503, error: 'Slack not configured' };

  let noAccount: boolean;
  let missing: string[];
  try {
    ({ noAccount, missing } = await slackChannelsNotIn(slack, email, wanted));
  } catch (err) {
    console.error('[slack] sender lookup or channel membership check failed:', err);
    return { status: 502, error: 'Could not check the Slack channels' };
  }
  if (noAccount) return { status: 403, error: `No Slack account uses ${email}, so you can't post to Slack` };
  if (missing.length > 0) {
    return { status: 403, error: `You can only post to Slack channels you are in (not in: ${missing.join(', ')})` };
  }
  return null;
}

/**
 * Which of `channelIds` the user with `email` is not in, as the org's bot
 * sees them: all of them when no Slack account uses that email (`noAccount`).
 * Lists the user's channels once, however many are asked about. Throws when
 * Slack can't be asked (an API error, a rate limit, a timeout), so a caller
 * can tell "not a member" from "could not check".
 */
export async function slackChannelsNotIn(slack: SlackClient, email: string, channelIds: readonly string[]): Promise<{ noAccount: boolean; missing: string[] }> {
  return channelsNotIn(await slackUserChannelIds(slack, email), channelIds);
}

/**
 * The ids of the channels the user with `email` is in, as the org's bot sees
 * them, or null when no Slack account uses that email: one user lookup and one
 * channel listing. Throws when Slack can't be asked.
 */
export async function slackUserChannelIds(slack: SlackClient, email: string): Promise<ReadonlySet<string> | null> {
  const slackUserId = await slack.findSlackUserIdByEmail(email);
  if (!slackUserId) return null;
  return new Set((await slack.listSlackUserChannels(slackUserId)).map((c) => c.id));
}

/** Which of `channelIds` aren't among `mine`: all of them when it is null (no Slack account). */
export function channelsNotIn(mine: ReadonlySet<string> | null, channelIds: readonly string[]): { noAccount: boolean; missing: string[] } {
  const wanted = [...new Set(channelIds)];
  if (!mine) return { noAccount: true, missing: wanted };
  return { noAccount: false, missing: wanted.filter((id) => !mine.has(id)) };
}
