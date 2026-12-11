import { z } from 'zod';
import { ToolApiError } from '@/lib/dashboards/data-sources/tool-failure';
import { cachedClient, clientKey, connectorSecret, declaredPackSettings, type ClientSlot } from '../connectors/settings';
import type { ConnectorSettings } from '../connectors/types';
import { cappedFetch } from './mcp-tools';

const FRONT_API_BASE = 'https://api2.frontapp.com';
/** A company's own API host (`https://acme.api.frontapp.com`), which Front may use in the links it returns. */
const FRONT_COMPANY_HOST_SUFFIX = '.api.frontapp.com';

/**
 * Whether a link from Front's answer is on Front's API, so it may get the token:
 * https on api2.frontapp.com or a company subdomain of api.frontapp.com, with no
 * credentials or port in the URL.
 */
function isFrontApiUrl(raw: string): boolean {
  let url: URL;
  try {
    url = new URL(raw);
  } catch {
    return false;
  }
  if (url.protocol !== 'https:' || url.username !== '' || url.password !== '' || url.port !== '') return false;
  const host = url.hostname;
  return host === new URL(FRONT_API_BASE).hostname || (host.endsWith(FRONT_COMPANY_HOST_SUFFIX) && host.length > FRONT_COMPANY_HOST_SUFFIX.length);
}

/**
 * The inboxes the tools read conversations from: `integrations.front.inboxIds`,
 * or with no stored config the declared pack's (there was never an env var).
 * Throws when there are none: the tools must not fall back to every inbox the
 * token can read.
 */
export function frontInboxIds(settings: ConnectorSettings<'front'>): string[] {
  const ids = settings.source === 'org-config' ? settings.config.inboxIds : (declaredPackSettings('front')?.inboxIds ?? []);
  if (ids.length === 0) throw new Error('No Front inbox is configured (integrations.front.inboxIds)');
  return ids;
}

// Front API rate limit is 50 req/min on the standard plan. Space requests
// by ~1.2s to stay below it without exposing 429s to the model.
export const MIN_REQUEST_SPACING_MS = 1_200;
// The time of the last request, per token: the limit is per Front account.
const limiter: ClientSlot<{ lastRequestAt: number }> = {};

async function sleep(ms: number): Promise<void> {
  await new Promise((resolve) => setTimeout(resolve, ms));
}

async function frontFetch(url: string, settings: ConnectorSettings<'front'>): Promise<unknown> {
  const token = await connectorSecret(settings, (c) => c.tokenRef, 'FRONT_TOOL_CALL_TOKEN');
  const state = cachedClient(limiter, clientKey(token), () => ({ lastRequestAt: 0 }));
  const since = Date.now() - state.lastRequestAt;
  if (since < MIN_REQUEST_SPACING_MS) {
    await sleep(MIN_REQUEST_SPACING_MS - since);
  }
  state.lastRequestAt = Date.now();

  // Front's answers are read whole: past MAX_RESPONSE_BYTES the read errors instead.
  let response = await cappedFetch(fetch)(url, {
    headers: {
      Authorization: `Bearer ${token}`,
      Accept: 'application/json',
    },
    signal: AbortSignal.timeout(15_000),
  });

  if (response.status === 429) {
    const retryAfter = Number(response.headers.get('Retry-After') ?? '2');
    await sleep(Math.max(1, retryAfter) * 1000);
    state.lastRequestAt = Date.now();
    response = await cappedFetch(fetch)(url, {
      headers: {
        Authorization: `Bearer ${token}`,
        Accept: 'application/json',
      },
      signal: AbortSignal.timeout(15_000),
    });
  }

  if (!response.ok) {
    const body = await response.text();
    throw new ToolApiError(`Front API ${response.status} for ${url}: ${body.slice(0, 500)}`, response.status);
  }

  return response.json();
}

type FrontEnvelope = {
  _results?: unknown[];
  _pagination?: { next?: string | null };
};

// Strips `_links` from a single resource to reduce response noise.
function stripLinks(value: unknown): unknown {
  if (value === null || typeof value !== 'object') return value;
  if (Array.isArray(value)) return value.map(stripLinks);
  const out: Record<string, unknown> = {};
  for (const [k, v] of Object.entries(value as Record<string, unknown>)) {
    if (k === '_links') continue;
    out[k] = stripLinks(v);
  }
  return out;
}

async function fetchPaginated(
  initialUrl: string,
  maxPages: number,
  settings: ConnectorSettings<'front'>,
): Promise<{ results: unknown[]; pages_fetched: number; has_more: boolean; next_url: string | null }> {
  const results: unknown[] = [];
  let url: string | null = initialUrl;
  let pages = 0;
  let hasMore = false;

  while (url && pages < maxPages) {
    const data = (await frontFetch(url, settings)) as FrontEnvelope;
    if (Array.isArray(data._results)) {
      for (const item of data._results) {
        results.push(stripLinks(item));
      }
    }
    pages += 1;
    const raw = data._pagination?.next;
    const next = typeof raw === 'string' && raw !== '' ? raw : null;
    hasMore = next !== null;
    // The next page's URL gets the token, so only one on Front's API is followed, or handed to the model.
    url = next !== null && isFrontApiUrl(next) ? next : null;
    if (next !== null && url === null) console.warn('[front] not following a next-page link off the Front API');
  }

  return {
    results,
    pages_fetched: pages,
    has_more: hasMore,
    next_url: url,
  };
}

// ── Schemas ─────────────────────────────────────────────────────────

export const listRecentConversationsSchema = z.object({
  limit: z.number().optional().default(50).describe('Max conversations per page (1-100). Default 50.'),
  statuses: z
    .array(z.enum(['open', 'archived', 'assigned', 'unassigned', 'deleted']))
    .optional()
    .describe('Filter by conversation status. Omit to include all.'),
  max_pages: z.number().optional().default(1).describe('How many pages to follow (default 1). Each page costs 1.2s due to rate limiting; cap at 5.'),
});

export const getConversationSchema = z.object({
  conversation_id: z.string().describe('Front conversation id (must start with "cnv_"). Front returns a 301 for merged conversations; redirects are followed automatically.'),
});

export const getConversationMessagesSchema = z.object({
  conversation_id: z.string().describe('Front conversation id (starts with "cnv_").'),
  limit: z.number().optional().default(50).describe('Max messages per page (1-100). Default 50.'),
  max_pages: z.number().optional().default(1).describe('Pages of message history to fetch (default 1, cap 5).'),
});

export const getConversationCommentsSchema = z.object({
  conversation_id: z.string().describe('Front conversation id (starts with "cnv_").'),
});

export const getContactByEmailSchema = z.object({
  email: z.string().describe('Email address of the contact to look up. Will be URL-encoded.'),
});

export const listTeammatesSchema = z.object({
  limit: z.number().optional().default(200).describe('Max teammates (default 200). Teammate ids start with "tea_".'),
});

// ── Tool definitions ────────────────────────────────────────────────

export const frontTools = [
  {
    name: 'list_recent_conversations',
    description:
      'List Front conversations from the configured inbox, sorted by most recent activity. Use for time-windowed questions like "messages in the last N minutes" — each conversation has a `last_message_at` epoch timestamp you can filter client-side. Ids returned start with `cnv_`. Only returns conversations from the configured inbox.',
    input_schema: {
      type: 'object' as const,
      properties: {
        limit: { type: 'number', description: 'Max conversations per page (1-100). Default 50.' },
        statuses: {
          type: 'array',
          items: { type: 'string', enum: ['open', 'archived', 'assigned', 'unassigned', 'deleted'] },
          description: 'Filter by conversation status. Omit to include all.',
        },
        max_pages: { type: 'number', description: 'Pages to follow (default 1, cap 5). Each page adds ~1.2s of rate-limit delay.' },
      },
      required: [],
    },
  },
  {
    name: 'get_conversation',
    description: 'Fetch metadata for a single Front conversation by id (starts with `cnv_`). Returns subject, status, assignee, recipient, tags, timestamps.',
    input_schema: {
      type: 'object' as const,
      properties: {
        conversation_id: { type: 'string', description: 'Front conversation id (starts with "cnv_").' },
      },
      required: ['conversation_id'],
    },
  },
  {
    name: 'get_conversation_messages',
    description:
      'Fetch the message history of a Front conversation (inbound + outbound). Each message includes author, body, timestamps, and id (starts with `msg_`). Use after `list_recent_conversations` to read what users are actually saying.',
    input_schema: {
      type: 'object' as const,
      properties: {
        conversation_id: { type: 'string', description: 'Front conversation id (starts with "cnv_").' },
        limit: { type: 'number', description: 'Max messages per page (1-100). Default 50.' },
        max_pages: { type: 'number', description: 'Pages to follow (default 1, cap 5).' },
      },
      required: ['conversation_id'],
    },
  },
  {
    name: 'get_conversation_comments',
    description: 'Fetch internal-note comments on a Front conversation. Comment ids start with `com_`. These are teammate-only notes, not customer-visible messages.',
    input_schema: {
      type: 'object' as const,
      properties: {
        conversation_id: { type: 'string', description: 'Front conversation id (starts with "cnv_").' },
      },
      required: ['conversation_id'],
    },
  },
  {
    name: 'get_contact_by_email',
    description: 'Look up a Front contact by email address. Returns the contact (id starts with `crd_`) which you can pass to `get_contact_conversations` to list all of that customer\'s threads.',
    input_schema: {
      type: 'object' as const,
      properties: {
        email: { type: 'string', description: 'Email address to look up.' },
      },
      required: ['email'],
    },
  },
  {
    name: 'list_teammates',
    description: 'List Front teammates. Use to translate `tea_` ids (e.g. assignee, message author) into human names.',
    input_schema: {
      type: 'object' as const,
      properties: {
        limit: { type: 'number', description: 'Max teammates (default 200).' },
      },
      required: [],
    },
  },
];

// ── Execution ───────────────────────────────────────────────────────

/** Front takes 1-100 per page; outside that the merged multi-inbox cut would not match what one inbox returns. */
function capLimit(requested: number): number {
  if (!Number.isFinite(requested)) return 50;
  return Math.min(100, Math.max(1, Math.floor(requested)));
}

function capMaxPages(requested: number): number {
  if (!Number.isFinite(requested) || requested < 1) return 1;
  return Math.min(5, Math.floor(requested));
}

export async function executeListRecentConversations(args: z.infer<typeof listRecentConversationsSchema>, settings: ConnectorSettings<'front'>) {
  const limit = capLimit(args.limit ?? 50);
  const params = new URLSearchParams();
  params.set('limit', String(limit));
  if (args.statuses?.length) {
    for (const status of args.statuses) {
      params.append('q[statuses][]', status);
    }
  }
  const inboxIds = frontInboxIds(settings);
  const maxPages = capMaxPages(args.max_pages ?? 1);
  const pages = [];
  for (const inboxId of inboxIds) {
    pages.push(await fetchPaginated(`${FRONT_API_BASE}/inboxes/${encodeURIComponent(inboxId)}/conversations?${params}`, maxPages, settings));
  }
  if (pages.length === 1) {
    const [page] = pages;
    return {
      conversations: page.results,
      count: page.results.length,
      pages_fetched: page.pages_fetched,
      has_more: page.has_more,
      next_url: page.next_url,
    };
  }
  // Several inboxes: one list, most recent activity first, as one inbox returns it.
  // A conversation can sit in more than one of them; it is listed and counted once.
  const seen = new Set<string>();
  const merged = pages
    .flatMap((p) => p.results)
    .filter((c) => {
      const id = conversationId(c);
      if (id === undefined) return true;
      if (seen.has(id)) return false;
      seen.add(id);
      return true;
    })
    .sort((a, b) => lastMessageAt(b) - lastMessageAt(a));
  // Each inbox returned up to limit × pages; cut the merged list back to what one inbox call would.
  const conversations = merged.slice(0, limit * maxPages);
  return {
    conversations,
    count: conversations.length,
    pages_fetched: pages.reduce((n, p) => n + p.pages_fetched, 0),
    has_more: pages.some((p) => p.has_more) || conversations.length < merged.length,
    // Each inbox pages on its own, so there is no single next page.
    next_url: null,
  };
}

function conversationId(conversation: unknown): string | undefined {
  const id = (conversation as { id?: unknown } | null)?.id;
  return typeof id === 'string' ? id : undefined;
}

function lastMessageAt(conversation: unknown): number {
  const value = (conversation as { last_message_at?: unknown } | null)?.last_message_at;
  return typeof value === 'number' ? value : 0;
}

async function assertConversationInScope(id: string, settings: ConnectorSettings<'front'>): Promise<unknown> {
  const allowedInboxIds = frontInboxIds(settings);
  // encodeURIComponent leaves `.`/`..` intact, and the URL parser would resolve them out of /conversations/.
  if (!/^cnv_[A-Za-z0-9]+$/.test(id)) throw new Error('Invalid Front conversation id');
  const url = `${FRONT_API_BASE}/conversations/${encodeURIComponent(id)}`;
  const conversation = await frontFetch(url, settings);
  const embedded = (conversation as { inboxes?: unknown } | null)?.inboxes;
  // Front may return inbox membership separately rather than embed it.
  const inboxes = Array.isArray(embedded)
    ? embedded
    : ((await frontFetch(`${url}/inboxes`, settings)) as FrontEnvelope | null)?._results;
  if (!Array.isArray(inboxes) || !inboxes.some((inbox) => {
    const inboxId = (inbox as { id?: unknown } | null)?.id;
    return typeof inboxId === 'string' && allowedInboxIds.includes(inboxId);
  })) {
    throw new Error('Conversation is outside the configured Front inboxes');
  }
  return conversation;
}

export async function executeGetConversation(args: z.infer<typeof getConversationSchema>, settings: ConnectorSettings<'front'>) {
  const data = await assertConversationInScope(args.conversation_id, settings);
  return stripLinks(data);
}

export async function executeGetConversationMessages(args: z.infer<typeof getConversationMessagesSchema>, settings: ConnectorSettings<'front'>) {
  await assertConversationInScope(args.conversation_id, settings);
  const params = new URLSearchParams({ limit: String(args.limit ?? 50) });
  const page = await fetchPaginated(
    `${FRONT_API_BASE}/conversations/${encodeURIComponent(args.conversation_id)}/messages?${params}`,
    capMaxPages(args.max_pages ?? 1),
    settings,
  );
  return {
    messages: page.results,
    count: page.results.length,
    pages_fetched: page.pages_fetched,
    has_more: page.has_more,
    next_url: page.next_url,
  };
}

export async function executeGetConversationComments(args: z.infer<typeof getConversationCommentsSchema>, settings: ConnectorSettings<'front'>) {
  await assertConversationInScope(args.conversation_id, settings);
  const page = await fetchPaginated(
    `${FRONT_API_BASE}/conversations/${encodeURIComponent(args.conversation_id)}/comments`,
    1,
    settings,
  );
  return {
    comments: page.results,
    count: page.results.length,
  };
}

export async function executeGetContactByEmail(args: z.infer<typeof getContactByEmailSchema>, settings: ConnectorSettings<'front'>) {
  const data = await frontFetch(`${FRONT_API_BASE}/contacts/alt:email:${encodeURIComponent(args.email)}`, settings);
  return stripLinks(data);
}

export async function executeListTeammates(args: z.infer<typeof listTeammatesSchema>, settings: ConnectorSettings<'front'>) {
  const params = new URLSearchParams({ limit: String(args.limit ?? 200) });
  const page = await fetchPaginated(`${FRONT_API_BASE}/teammates?${params}`, 1, settings);
  return {
    teammates: page.results,
    count: page.results.length,
  };
}
