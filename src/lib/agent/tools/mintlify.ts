import { z } from 'zod';
import { ToolApiError } from '@/lib/dashboards/data-sources/tool-failure';
import { connectorSecret } from '../connectors/settings';
import type { ConnectorSettings } from '../connectors/types';
import { cappedFetch } from './mcp-tools';

const MINTLIFY_API_BASE = 'https://api.mintlify.com/v1';

function getToken(settings: ConnectorSettings<'mintlify'>): Promise<string> {
  return connectorSecret(settings, (c) => c.tokenRef, 'MINTLIFY_TOKEN');
}

async function getProjectId(settings: ConnectorSettings<'mintlify'>): Promise<string> {
  if (settings.source === 'org-config' && settings.config.projectId) return settings.config.projectId;
  return connectorSecret(settings, (c) => c.projectIdRef, 'MINTLIFY_PRODUCT_ID');
}

async function analyticsBase(settings: ConnectorSettings<'mintlify'>): Promise<string> {
  return `${MINTLIFY_API_BASE}/analytics/${encodeURIComponent(await getProjectId(settings))}`;
}

async function sleep(ms: number): Promise<void> {
  await new Promise((resolve) => setTimeout(resolve, ms));
}

function redactUrl(rawUrl: string): string {
  try {
    const u = new URL(rawUrl);
    const parts = u.pathname.split('/');
    const idx = parts.indexOf('analytics');
    if (idx >= 0 && parts[idx + 1]) parts[idx + 1] = '<project>';
    return parts.join('/');
  } catch {
    return '<url>';
  }
}

async function mintlifyFetch(url: string, settings: ConnectorSettings<'mintlify'>): Promise<unknown> {
  const token = await getToken(settings);
  // Mintlify's answers are read whole: past MAX_RESPONSE_BYTES the read errors instead.
  let response = await cappedFetch(fetch)(url, {
    headers: {
      Authorization: `Bearer ${token}`,
      Accept: 'application/json',
    },
    signal: AbortSignal.timeout(15_000),
  });

  if (response.status === 429) {
    const raw = Number(response.headers.get('Retry-After') ?? '2');
    const retryAfter = Number.isFinite(raw) ? raw : 2;
    await sleep(Math.max(1, retryAfter) * 1000);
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
    throw new ToolApiError(
      `Mintlify API ${response.status} for ${redactUrl(url)}: ${body.slice(0, 500)}`,
      response.status,
    );
  }

  return response.json();
}

function capMaxPages(requested: number | undefined): number {
  const n = requested ?? 1;
  if (!Number.isFinite(n) || n < 1) return 1;
  return Math.min(5, Math.floor(n));
}

type CursorEnvelope = {
  nextCursor?: string | null;
  hasMore?: boolean;
} & Record<string, unknown>;

async function fetchCursorPaginated(
  initialUrl: string,
  maxPages: number,
  resultsKey: string,
  settings: ConnectorSettings<'mintlify'>,
): Promise<{
  results: unknown[];
  pages_fetched: number;
  has_more: boolean;
  next_cursor: string | null;
}> {
  const results: unknown[] = [];
  let url: string | null = initialUrl;
  let pages = 0;
  let nextCursor: string | null = null;
  let hasMore = false;

  while (url && pages < maxPages) {
    const data = (await mintlifyFetch(url, settings)) as CursorEnvelope;
    const items = data[resultsKey];
    if (Array.isArray(items)) {
      for (const item of items) results.push(item);
    }
    pages += 1;
    nextCursor = (data.nextCursor as string | null) ?? null;
    hasMore = Boolean(data.hasMore) || (nextCursor !== null && nextCursor !== undefined);

    if (hasMore && nextCursor && pages < maxPages) {
      const u = new URL(initialUrl);
      u.searchParams.set('cursor', nextCursor);
      url = u.toString();
    } else {
      url = null;
    }
  }

  return {
    results,
    pages_fetched: pages,
    has_more: hasMore,
    next_cursor: nextCursor,
  };
}

type OffsetEnvelope = {
  totals?: unknown;
  hasMore?: boolean;
} & Record<string, unknown>;

async function fetchOffsetPaginated(
  baseUrl: string,
  maxPages: number,
  resultsKey: string,
  limit: number,
  settings: ConnectorSettings<'mintlify'>,
): Promise<{
  totals: unknown;
  results: unknown[];
  pages_fetched: number;
  has_more: boolean;
}> {
  const results: unknown[] = [];
  let totals: unknown = null;
  let pages = 0;
  let offset = 0;
  let hasMore = true;

  while (hasMore && pages < maxPages) {
    const u = new URL(baseUrl);
    u.searchParams.set('limit', String(limit));
    u.searchParams.set('offset', String(offset));
    const data = (await mintlifyFetch(u.toString(), settings)) as OffsetEnvelope;

    if (pages === 0) totals = data.totals ?? null;
    const items = data[resultsKey];
    if (Array.isArray(items)) {
      for (const item of items) results.push(item);
    }
    pages += 1;
    hasMore = Boolean(data.hasMore);
    offset += limit;
  }

  return {
    totals,
    results,
    pages_fetched: pages,
    has_more: hasMore,
  };
}

function appendCommon(
  params: URLSearchParams,
  args: { date_from?: string; date_to?: string },
): void {
  if (args.date_from) params.set('dateFrom', args.date_from);
  if (args.date_to) params.set('dateTo', args.date_to);
}

const FEEDBACK_SOURCE_ENUM = ['code_snippet', 'contextual', 'agent', 'thumbs_only'] as const;

// ── Schemas ─────────────────────────────────────────────────────────

export const mintlifyGetAssistantConversationsSchema = z.object({
  date_from: z.string().optional().describe('ISO 8601 or YYYY-MM-DD lower bound (inclusive).'),
  date_to: z.string().optional().describe('ISO 8601 or YYYY-MM-DD upper bound (exclusive).'),
  limit: z.number().optional().default(100).describe('Conversations per page (1-1000). Default 100.'),
  cursor: z.string().optional().describe('Resume from a previous response\'s next_cursor.'),
  max_pages: z.number().optional().default(1).describe('Pages to follow (default 1, cap 5).'),
});

export const mintlifyGetAssistantCallerStatsSchema = z.object({
  date_from: z.string().optional().describe('ISO 8601 or YYYY-MM-DD lower bound (inclusive).'),
  date_to: z.string().optional().describe('ISO 8601 or YYYY-MM-DD upper bound (exclusive).'),
});

export const mintlifyGetPageViewsSchema = z.object({
  date_from: z.string().optional().describe('ISO 8601 or YYYY-MM-DD lower bound (inclusive).'),
  date_to: z.string().optional().describe('ISO 8601 or YYYY-MM-DD upper bound (exclusive).'),
  limit: z.number().optional().default(50).describe('Rows per page (1-250). Default 50.'),
  max_pages: z.number().optional().default(1).describe('Pages to follow (default 1, cap 5).'),
});

export const mintlifyGetUniqueVisitorsSchema = z.object({
  date_from: z.string().optional().describe('ISO 8601 or YYYY-MM-DD lower bound (inclusive).'),
  date_to: z.string().optional().describe('ISO 8601 or YYYY-MM-DD upper bound (exclusive).'),
  limit: z.number().optional().default(50).describe('Rows per page (1-250). Default 50.'),
  max_pages: z.number().optional().default(1).describe('Pages to follow (default 1, cap 5).'),
});

export const mintlifyGetSearchQueriesSchema = z.object({
  date_from: z.string().optional().describe('ISO 8601 or YYYY-MM-DD lower bound (inclusive).'),
  date_to: z.string().optional().describe('ISO 8601 or YYYY-MM-DD upper bound (exclusive).'),
  limit: z.number().optional().default(50).describe('Rows per page (1-100). Default 50.'),
  cursor: z.string().optional().describe('Resume from a previous response\'s next_cursor.'),
  max_pages: z.number().optional().default(1).describe('Pages to follow (default 1, cap 5).'),
});

export const mintlifyGetFeedbackSchema = z.object({
  date_from: z.string().optional().describe('ISO 8601 or YYYY-MM-DD lower bound (inclusive).'),
  date_to: z.string().optional().describe('ISO 8601 or YYYY-MM-DD upper bound (exclusive).'),
  source: z.enum(FEEDBACK_SOURCE_ENUM).optional().describe('Filter by feedback source.'),
  status: z.string().optional().describe('CSV of statuses: pending,in_progress,resolved,dismissed.'),
  limit: z.number().optional().default(50).describe('Rows per page (1-100). Default 50.'),
  cursor: z.string().optional().describe('Resume from a previous response\'s next_cursor.'),
  max_pages: z.number().optional().default(1).describe('Pages to follow (default 1, cap 5).'),
});

export const mintlifyGetFeedbackByPageSchema = z.object({
  date_from: z.string().optional().describe('ISO 8601 or YYYY-MM-DD lower bound (inclusive).'),
  date_to: z.string().optional().describe('ISO 8601 or YYYY-MM-DD upper bound (exclusive).'),
  source: z.enum(FEEDBACK_SOURCE_ENUM).optional().describe('Filter by feedback source.'),
  status: z.string().optional().describe('CSV of statuses: pending,in_progress,resolved,dismissed.'),
  limit: z.number().optional().default(10).describe('Rows per page (1-100). Default 10.'),
});

// ── Tool definitions ────────────────────────────────────────────────

const COMMON_DATE_PROPS = {
  date_from: { type: 'string', description: 'ISO 8601 or YYYY-MM-DD lower bound (inclusive).' },
  date_to: { type: 'string', description: 'ISO 8601 or YYYY-MM-DD upper bound (exclusive).' },
} as const;

export const mintlifyTools = [
  {
    name: 'mintlify_get_assistant_conversations',
    description:
      'List Mintlify AI assistant conversations from the documentation site. Each entry includes the user query, assistant response, source pages cited, and a `resolutionStatus` of "answered" or "unanswered" — unanswered conversations highlight documentation gaps. Cursor-paginated.',
    input_schema: {
      type: 'object' as const,
      properties: {
        ...COMMON_DATE_PROPS,
        limit: { type: 'number', description: 'Conversations per page (1-1000). Default 100.' },
        cursor: { type: 'string', description: 'Resume from a previous response\'s next_cursor.' },
        max_pages: { type: 'number', description: 'Pages to follow (default 1, cap 5).' },
      },
      required: [],
    },
  },
  {
    name: 'mintlify_get_assistant_caller_stats',
    description:
      'Get aggregate counts of Mintlify assistant queries by caller type (web, api, other, total). Use to answer "how is the assistant being used" and to compare web-doc usage vs API/SDK usage. Single object response, no pagination.',
    input_schema: {
      type: 'object' as const,
      properties: { ...COMMON_DATE_PROPS },
      required: [],
    },
  },
  {
    name: 'mintlify_get_page_views',
    description:
      'Per-path documentation page views, broken down by `human` vs `ai` vs `total` traffic. Returns both the raw `views` array and a chart-ready `{columns, rows}` projection — pipe straight into generate_chart. Offset-paginated.',
    input_schema: {
      type: 'object' as const,
      properties: {
        ...COMMON_DATE_PROPS,
        limit: { type: 'number', description: 'Rows per page (1-250). Default 50.' },
        max_pages: { type: 'number', description: 'Pages to follow (default 1, cap 5).' },
      },
      required: [],
    },
  },
  {
    name: 'mintlify_get_unique_visitors',
    description:
      'Per-path unique visitor counts, broken down by `human` vs `ai` vs `total`. Returns both the raw `visitors` array and a chart-ready `{columns, rows}` projection. Offset-paginated.',
    input_schema: {
      type: 'object' as const,
      properties: {
        ...COMMON_DATE_PROPS,
        limit: { type: 'number', description: 'Rows per page (1-250). Default 50.' },
        max_pages: { type: 'number', description: 'Pages to follow (default 1, cap 5).' },
      },
      required: [],
    },
  },
  {
    name: 'mintlify_get_search_queries',
    description:
      'Top in-doc search queries with hit counts, click-through rate, top clicked page, and last-searched timestamp. Use to find what users are looking for and where search is failing (low ctr). Cursor-paginated.',
    input_schema: {
      type: 'object' as const,
      properties: {
        ...COMMON_DATE_PROPS,
        limit: { type: 'number', description: 'Rows per page (1-100). Default 50.' },
        cursor: { type: 'string', description: 'Resume from a previous response\'s next_cursor.' },
        max_pages: { type: 'number', description: 'Pages to follow (default 1, cap 5).' },
      },
      required: [],
    },
  },
  {
    name: 'mintlify_get_feedback',
    description:
      'Individual user feedback entries on the docs (thumbs, code snippet feedback, contextual notes, agent reports). Filterable by `source` and `status`. Cursor-paginated.',
    input_schema: {
      type: 'object' as const,
      properties: {
        ...COMMON_DATE_PROPS,
        source: {
          type: 'string',
          enum: [...FEEDBACK_SOURCE_ENUM],
          description: 'Filter by feedback source.',
        },
        status: {
          type: 'string',
          description: 'CSV of statuses: pending,in_progress,resolved,dismissed.',
        },
        limit: { type: 'number', description: 'Rows per page (1-100). Default 50.' },
        cursor: { type: 'string', description: 'Resume from a previous response\'s next_cursor.' },
        max_pages: { type: 'number', description: 'Pages to follow (default 1, cap 5).' },
      },
      required: [],
    },
  },
  {
    name: 'mintlify_get_feedback_by_page',
    description:
      'Per-page feedback rollup: thumbsUp, thumbsDown, code, total. Use to find pages with the worst feedback. Single page response (no cursor); raise `limit` up to 100 for a wider view.',
    input_schema: {
      type: 'object' as const,
      properties: {
        ...COMMON_DATE_PROPS,
        source: {
          type: 'string',
          enum: [...FEEDBACK_SOURCE_ENUM],
          description: 'Filter by feedback source.',
        },
        status: {
          type: 'string',
          description: 'CSV of statuses: pending,in_progress,resolved,dismissed.',
        },
        limit: { type: 'number', description: 'Rows per page (1-100). Default 10.' },
      },
      required: [],
    },
  },
];

// ── Execution ───────────────────────────────────────────────────────

export async function executeMintlifyGetAssistantConversations(
  args: z.infer<typeof mintlifyGetAssistantConversationsSchema>,
  settings: ConnectorSettings<'mintlify'>,
) {
  const params = new URLSearchParams();
  appendCommon(params, args);
  params.set('limit', String(args.limit ?? 100));
  if (args.cursor) params.set('cursor', args.cursor);
  const page = await fetchCursorPaginated(
    `${await analyticsBase(settings)}/assistant?${params}`,
    capMaxPages(args.max_pages),
    'conversations',
    settings,
  );
  return {
    conversations: page.results,
    count: page.results.length,
    pages_fetched: page.pages_fetched,
    has_more: page.has_more,
    next_cursor: page.next_cursor,
  };
}

export async function executeMintlifyGetAssistantCallerStats(
  args: z.infer<typeof mintlifyGetAssistantCallerStatsSchema>,
  settings: ConnectorSettings<'mintlify'>,
) {
  const params = new URLSearchParams();
  appendCommon(params, args);
  const qs = params.toString();
  const url = `${await analyticsBase(settings)}/assistant/caller-stats${qs ? `?${qs}` : ''}`;
  return mintlifyFetch(url, settings);
}

type ViewRow = { path: string; human: number; ai: number; total: number };

export async function executeMintlifyGetPageViews(
  args: z.infer<typeof mintlifyGetPageViewsSchema>,
  settings: ConnectorSettings<'mintlify'>,
) {
  const params = new URLSearchParams();
  appendCommon(params, args);
  const limit = args.limit ?? 50;
  const page = await fetchOffsetPaginated(
    `${await analyticsBase(settings)}/views?${params}`,
    capMaxPages(args.max_pages),
    'views',
    limit,
    settings,
  );
  const views = page.results as ViewRow[];
  return {
    totals: page.totals,
    views,
    columns: ['path', 'human', 'ai', 'total'],
    rows: views.map((v) => [v.path, v.human, v.ai, v.total]),
    row_count: views.length,
    pages_fetched: page.pages_fetched,
    has_more: page.has_more,
  };
}

type VisitorRow = { path: string; human: number; ai: number; total: number };

export async function executeMintlifyGetUniqueVisitors(
  args: z.infer<typeof mintlifyGetUniqueVisitorsSchema>,
  settings: ConnectorSettings<'mintlify'>,
) {
  const params = new URLSearchParams();
  appendCommon(params, args);
  const limit = args.limit ?? 50;
  const page = await fetchOffsetPaginated(
    `${await analyticsBase(settings)}/visitors?${params}`,
    capMaxPages(args.max_pages),
    'visitors',
    limit,
    settings,
  );
  const visitors = page.results as VisitorRow[];
  return {
    totals: page.totals,
    visitors,
    columns: ['path', 'human', 'ai', 'total'],
    rows: visitors.map((v) => [v.path, v.human, v.ai, v.total]),
    row_count: visitors.length,
    pages_fetched: page.pages_fetched,
    has_more: page.has_more,
  };
}

export async function executeMintlifyGetSearchQueries(
  args: z.infer<typeof mintlifyGetSearchQueriesSchema>,
  settings: ConnectorSettings<'mintlify'>,
) {
  const params = new URLSearchParams();
  appendCommon(params, args);
  params.set('limit', String(args.limit ?? 50));
  if (args.cursor) params.set('cursor', args.cursor);
  const page = await fetchCursorPaginated(
    `${await analyticsBase(settings)}/searches?${params}`,
    capMaxPages(args.max_pages),
    'searches',
    settings,
  );
  return {
    searches: page.results,
    count: page.results.length,
    pages_fetched: page.pages_fetched,
    has_more: page.has_more,
    next_cursor: page.next_cursor,
  };
}

export async function executeMintlifyGetFeedback(
  args: z.infer<typeof mintlifyGetFeedbackSchema>,
  settings: ConnectorSettings<'mintlify'>,
) {
  const params = new URLSearchParams();
  appendCommon(params, args);
  params.set('limit', String(args.limit ?? 50));
  if (args.source) params.set('source', args.source);
  if (args.status) params.set('status', args.status);
  if (args.cursor) params.set('cursor', args.cursor);
  const page = await fetchCursorPaginated(
    `${await analyticsBase(settings)}/feedback?${params}`,
    capMaxPages(args.max_pages),
    'feedback',
    settings,
  );
  return {
    feedback: page.results,
    count: page.results.length,
    pages_fetched: page.pages_fetched,
    has_more: page.has_more,
    next_cursor: page.next_cursor,
  };
}

export async function executeMintlifyGetFeedbackByPage(
  args: z.infer<typeof mintlifyGetFeedbackByPageSchema>,
  settings: ConnectorSettings<'mintlify'>,
) {
  const params = new URLSearchParams();
  appendCommon(params, args);
  params.set('limit', String(args.limit ?? 10));
  if (args.source) params.set('source', args.source);
  if (args.status) params.set('status', args.status);
  return mintlifyFetch(`${await analyticsBase(settings)}/feedback/by-page?${params}`, settings);
}
