import { z } from 'zod';
import { ToolApiError } from '@/lib/dashboards/data-sources/tool-failure';
import { isSentryHost, offHostEnvRefHost } from '@/lib/org-config/schema';
import { connectorSecret, connectorFetch } from '../connectors/settings';
import type { ConnectorSettings } from '../connectors/types';

export const DEFAULT_SENTRY_API_URL = 'https://us.sentry.io/api/0';

/**
 * The organization the tool searches and the API it calls:
 * `integrations.sentry.orgSlug` / `apiUrl`, or with no stored config the
 * SENTRY_ORG_SLUG / SENTRY_API_URL env (the connector is off without a slug).
 */
export function sentryTarget(settings: ConnectorSettings<'sentry'>): { apiUrl: string; orgSlug: string } {
  if (settings.source === 'org-config') {
    // The schema requires orgSlug on an enabled integration; this is the type's view.
    if (!settings.config.orgSlug) throw new Error('integrations.sentry.orgSlug is not set in the org config');
    // Re-checks the schema rule (SentryIntegrationSchema) in case a config
    // reaches this without validation: a host off sentry.io never gets an env token.
    // The URL is built by joining strings, so one that doesn't parse ("https://") would take its host from the path.
    if (settings.config.apiUrl !== undefined && !URL.canParse(settings.config.apiUrl)) {
      throw new Error('integrations.sentry.apiUrl is not a valid URL');
    }
    const offHost = offHostEnvRefHost(settings.config.apiUrl, settings.config.tokenRef, isSentryHost);
    if (offHost) {
      throw new Error(`integrations.sentry.tokenRef must be a "secret:NAME" ref when apiUrl is not on sentry.io. Got ${settings.config.tokenRef} for ${offHost}`);
    }
    return { apiUrl: settings.config.apiUrl ?? DEFAULT_SENTRY_API_URL, orgSlug: settings.config.orgSlug };
  }
  const orgSlug = process.env.SENTRY_ORG_SLUG?.trim();
  if (!orgSlug) throw new Error('SENTRY_ORG_SLUG environment variable is not set');
  return { apiUrl: process.env.SENTRY_API_URL || DEFAULT_SENTRY_API_URL, orgSlug };
}

// Sentry's events API caps per_page well above what's useful for an LLM
// context; we bound it so a broad query can't blow the tool-result budget.
const MAX_LIMIT = 50;
const DEFAULT_LIMIT = 10;
const DEFAULT_STATS_PERIOD = '24h';
const DEFAULT_SORT = '-timestamp';

// ── Schemas ──────────────────────────────────────────────────────────

const DATASETS = ['discover', 'ourlogs'] as const;

export const searchSentrySchema = z.object({
  dataset: z
    .enum(DATASETS)
    .describe(
      "Which dataset to query. 'discover' = error events and transactions (Issues/Performance) — use for errors, exceptions, and performance data. 'ourlogs' = structured logs (Explore > Logs) — use for application logs, debug messages, and custom logging.",
    ),
  query: z
    .string()
    .describe(
      'Sentry search query: `key:value` pairs followed by optional raw text. Common keys: project, level, message, user.id, user.email, environment, release, event.type, transaction.duration. Supports comparison operators (transaction.duration:>1000), boolean logic (OR/AND, parentheses), multi-value shorthand (release:[12.0, 13.0]), exclusion (!level:info), and wildcards ("Safari 11*"). NOTE: `is:` filters (is:unresolved etc.) are NOT supported by this API.',
    ),
  stats_period: z
    .string()
    .optional()
    .describe(
      "Relative time window: '1h', '24h' (default), '7d', '14d', '30d', '90d'.",
    ),
  limit: z
    .number()
    .optional()
    .describe(`Max results to return (1-${MAX_LIMIT}). Default ${DEFAULT_LIMIT}.`),
  sort: z
    .string()
    .optional()
    .describe(
      "Sort order: '-timestamp' (newest first, default), 'timestamp' (oldest first), '-transaction.duration' (slowest first), 'transaction.duration' (fastest first).",
    ),
});

// ── Tool definitions ─────────────────────────────────────────────────

export const sentryTools = [
  {
    name: 'search_sentry',
    description:
      'Search Sentry events for the organization — errors, logs, transactions, and traces. Use whenever the user asks about Sentry, application errors/exceptions, crash reports, error rates, production logs, or slow transactions.\n\n' +
      'Pick the `dataset`: "discover" for error events and transactions (Issues/Performance), "ourlogs" for structured application logs.\n\n' +
      'IMPORTANT: `is:` queries (is:unresolved / is:resolved) are NOT supported by this search API — use other filters instead.\n\n' +
      'Query syntax is `key:value` pairs plus an optional raw text search that matches event titles/messages (CONTAINS). Example: `project:api level:error connection timeout`. Supports comparison operators (`transaction.duration:>5s`), boolean logic (`level:error AND (browser:Chrome OR browser:Firefox)`), multi-value shorthand (`release:[12.0, 13.0]`), exclusion (`!user.email:foo@bar.com`), and wildcards (`browser:"Safari 11*"`).',
    input_schema: {
      type: 'object' as const,
      properties: {
        dataset: {
          type: 'string',
          enum: [...DATASETS],
          description:
            "'discover' = error events and transactions (Issues/Performance). 'ourlogs' = structured logs (Explore > Logs).",
        },
        query: {
          type: 'string',
          description:
            'Sentry search query: `key:value` pairs (project, level, message, user.id, user.email, environment, release, event.type, transaction.duration) plus optional raw text. Supports >,<,>=,<=, OR/AND, parentheses, [a, b] shorthand, ! exclusion, and * wildcards. `is:` filters are NOT supported.',
        },
        stats_period: {
          type: 'string',
          description: "Relative time window: '1h', '24h' (default), '7d', '14d', '30d', '90d'.",
        },
        limit: {
          type: 'number',
          description: `Max results (1-${MAX_LIMIT}). Default ${DEFAULT_LIMIT}.`,
        },
        sort: {
          type: 'string',
          description:
            "Sort: '-timestamp' (newest, default), 'timestamp' (oldest), '-transaction.duration' (slowest), 'transaction.duration' (fastest).",
        },
      },
      required: ['dataset', 'query'],
    },
  },
];

// ── Execution ────────────────────────────────────────────────────────

type SentryEvent = {
  id: string;
  eventID: string;
  projectID: string;
  title: string;
  message?: string;
  level?: string;
  timestamp: string;
  platform?: string;
  eventType?: string;
  tags?: Record<string, string> | string;
  user?: Record<string, unknown> | string;
  // log-specific extras
  severity?: string;
  severityNumber?: number;
  traceId?: string;
  messageTemplate?: string;
  timestampPrecise?: string;
};

type RawSentryRow = Record<string, unknown>;

export async function executeSearchSentry(args: z.infer<typeof searchSentrySchema>, settings: ConnectorSettings<'sentry'>) {
  const pat = await connectorSecret(settings, (c) => c.tokenRef, 'SENTRY_PAT');
  const isLogs = args.dataset === 'ourlogs';
  const limit = Math.max(1, Math.min(MAX_LIMIT, Math.floor(args.limit ?? DEFAULT_LIMIT)));
  const statsPeriod = args.stats_period || DEFAULT_STATS_PERIOD;
  const sort = args.sort || DEFAULT_SORT;

  const { apiUrl, orgSlug } = sentryTarget(settings);
  const url = new URL(`${apiUrl}/organizations/${encodeURIComponent(orgSlug)}/events/`);
  url.searchParams.append('dataset', args.dataset);
  url.searchParams.append('query', args.query);
  url.searchParams.append('statsPeriod', statsPeriod);
  url.searchParams.append('per_page', limit.toString());

  // The logs dataset requires a different set of request parameters and fields.
  if (isLogs) {
    url.searchParams.append('orderby', sort);
    url.searchParams.append('sort', sort);
    url.searchParams.append('sampling', 'HIGHEST_ACCURACY_FLEX_TIME');
    url.searchParams.append('referrer', 'api.explore.logs-table');
    url.searchParams.append('highFidelity', 'true');
    url.searchParams.append('caseInsensitive', '');
  } else {
    url.searchParams.append('sort', sort);
  }

  const fields = isLogs
    ? [
        'id',
        'project.id',
        'trace',
        'severity_number',
        'severity',
        'timestamp',
        'timestamp_precise',
        'observed_timestamp',
        'message.template',
        'message',
      ]
    : [
        'id',
        'event.type',
        'project',
        'title',
        'message',
        'level',
        'timestamp',
        'platform',
        'user.display',
        'tags',
      ];
  for (const field of fields) {
    url.searchParams.append('field', field);
  }

  const response = await connectorFetch(settings, isSentryHost)(url.toString(), {
    headers: {
      Authorization: `Bearer ${pat}`,
      'Content-Type': 'application/json',
    },
    signal: AbortSignal.timeout(20_000),
  });

  if (!response.ok) {
    const body = await response.text();
    throw new ToolApiError(
      `Sentry API ${response.status} ${response.statusText}: ${body.slice(0, 500)}`,
      response.status,
    );
  }

  const json = (await response.json()) as { data?: RawSentryRow[] } | RawSentryRow[];
  const rawData: RawSentryRow[] = Array.isArray(json) ? json : json.data ?? [];

  const events: SentryEvent[] = isLogs
    ? rawData.map((log) => ({
        id: String(log.id ?? ''),
        eventID: String(log.id ?? ''),
        projectID: String(log['project.id'] ?? ''),
        title: String(log.message ?? log['message.template'] ?? ''),
        message: (log.message ?? log['message.template']) as string | undefined,
        level: log.severity as string | undefined,
        timestamp: String(log.timestamp ?? ''),
        timestampPrecise: log.timestamp_precise as string | undefined,
        platform: '',
        eventType: 'log',
        tags: '',
        user: '',
        severity: log.severity as string | undefined,
        severityNumber: log.severity_number as number | undefined,
        traceId: log.trace as string | undefined,
        messageTemplate: log['message.template'] as string | undefined,
      }))
    : rawData.map((event) => ({
        id: String(event.id ?? ''),
        eventID: String(event.id ?? ''),
        projectID: String(event.project ?? event['project.id'] ?? ''),
        title: String(event.title ?? event.message ?? event.transaction ?? ''),
        message: event.message as string | undefined,
        level: event.level as string | undefined,
        timestamp: String(event.timestamp ?? ''),
        platform: event.platform as string | undefined,
        eventType: event['event.type'] as string | undefined,
        tags: event.tags as Record<string, string> | string | undefined,
        user: (event['user.display'] ?? event.user) as Record<string, unknown> | string | undefined,
      }));

  return {
    success: true,
    count: events.length,
    events,
  };
}
