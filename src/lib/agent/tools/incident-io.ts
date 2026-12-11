import { z } from 'zod';
import { ToolApiError } from '@/lib/dashboards/data-sources/tool-failure';
import { isIncidentIoHost, offHostEnvRefHost } from '@/lib/org-config/schema';
import { clientKey, connectorFetch, connectorSecret } from '../connectors/settings';
import type { ConnectorSettings } from '../connectors/types';

export const DEFAULT_INCIDENT_IO_API_URL = 'https://api.incident.io';

/** `integrations.incidentIo.apiUrl`, or with no stored config INCIDENT_IO_API_URL; else the public API. */
export function incidentIoApiUrl(settings: ConnectorSettings<'incidentIo'>): string {
  if (settings.source === 'org-config') {
    // Re-checks the schema rule (IncidentIoIntegrationSchema) in case a config
    // reaches this without validation: a host off api.incident.io never gets an env key.
    // The URL is built by joining strings, so one that doesn't parse ("https://") would take its host from the path.
    if (settings.config.apiUrl !== undefined && !URL.canParse(settings.config.apiUrl)) {
      throw new Error('integrations.incidentIo.apiUrl is not a valid URL');
    }
    const offHost = offHostEnvRefHost(settings.config.apiUrl, settings.config.apiKeyRef, isIncidentIoHost);
    if (offHost) {
      throw new Error(`integrations.incidentIo.apiKeyRef must be a "secret:NAME" ref when apiUrl is not api.incident.io. Got ${settings.config.apiKeyRef} for ${offHost}`);
    }
    return settings.config.apiUrl ?? DEFAULT_INCIDENT_IO_API_URL;
  }
  return process.env.INCIDENT_IO_API_URL || DEFAULT_INCIDENT_IO_API_URL;
}

// incident.io caps page_size at 250. List endpoints are rate limited at 60/min,
// so the paging helpers below spend that budget deliberately rather than
// walking an unbounded result set.
const MAX_PAGE_SIZE = 250;
const MAX_LIMIT = 100;
const DEFAULT_LIMIT = 20;
// Ceiling on pages a single stats call will walk: 10 * 250 = 2500 incidents.
// Past that the answer is reported as partial rather than silently truncated.
const MAX_STATS_PAGES = 10;
// Separate budget for resolving an "INC-123" reference to an id. Same size, but
// a different job — it stops at the first match rather than walking the window.
const MAX_REFERENCE_SCAN_PAGES = 10;

const REQUEST_TIMEOUT_MS = 20_000;

/**
 * Status categories are fixed by incident.io, unlike statuses and severities,
 * which are per-organisation records addressed by ULID. That makes this the one
 * status filter the model can use without a lookup.
 *
 * Two of these are named differently in the incident.io dashboard than in the
 * API, so a user asking for "Active" or "Post-incident" incidents means `live`
 * and `learning` respectively. The tool descriptions carry that mapping.
 */
const STATUS_CATEGORIES = [
  'triage',
  'declined',
  'merged',
  'canceled',
  'live',
  'learning',
  'closed',
  'paused',
] as const;

const GROUP_BY = ['status_category', 'severity', 'incident_type', 'month'] as const;

/**
 * incident.io's list endpoint hides these categories unless you ask for them by
 * name. Verified against a live org: the unfiltered list returned 213 incidents,
 * while the same query with all eight categories named returned 868 — the
 * difference being 641 declined, 8 canceled and 6 merged.
 *
 * The default is the right one for "how many incidents did we have" (a declined
 * incident was never an incident), but it is invisible, and a silent 4x
 * undercount is exactly the kind of thing that ends up in a board deck. So when
 * a caller passes no status_category we say so in the result, rather than
 * relying on the model to remember it from the prompt.
 */
const HIDDEN_BY_DEFAULT = ['declined', 'canceled', 'merged'] as const;

const DEFAULT_SCOPE_NOTE =
  `No status_category filter was applied, so incident.io's default scope is in effect: ` +
  `${HIDDEN_BY_DEFAULT.join(', ')} incidents are EXCLUDED from this result. ` +
  `Say so if the user asked for a total, and pass status_category explicitly to include them.`;

function getApiKey(settings: ConnectorSettings<'incidentIo'>): Promise<string> {
  return connectorSecret(settings, (c) => c.apiKeyRef, 'INCIDENT_IO_API_KEY');
}

async function incidentIoFetch<T>(settings: ConnectorSettings<'incidentIo'>, path: string, params?: URLSearchParams): Promise<T> {
  const apiKey = await getApiKey(settings);
  const url = `${incidentIoApiUrl(settings)}${path}${params && [...params].length ? `?${params}` : ''}`;
  const response = await connectorFetch(settings, isIncidentIoHost)(url, {
    headers: {
      Authorization: `Bearer ${apiKey}`,
      'Content-Type': 'application/json',
    },
    signal: AbortSignal.timeout(REQUEST_TIMEOUT_MS),
  });

  if (!response.ok) {
    const body = await response.text();
    throw new ToolApiError(
      `incident.io API ${response.status} ${response.statusText}: ${body.slice(0, 500)}`,
      response.status,
    );
  }
  return (await response.json()) as T;
}

// ── incident.io wire types (only the fields we project) ──────────────

type Severity = { id: string; name: string; rank?: number; description?: string };
type IncidentStatus = { id: string; name: string; category: string };
type IncidentType = { id: string; name: string };
type Actor = { user?: { name?: string; email?: string }; api_key?: { name?: string } };

type RoleAssignment = {
  role?: { name?: string };
  assignee?: { name?: string; email?: string };
};

type CustomFieldEntry = {
  custom_field?: { name?: string };
  values?: Array<{
    value_text?: string;
    value_link?: string;
    value_numeric?: string;
    value_option?: { value?: string };
  }>;
};

type TimestampValue = {
  incident_timestamp?: { name?: string };
  value?: { value?: string };
};

type Incident = {
  id: string;
  reference: string;
  name: string;
  summary?: string;
  permalink?: string;
  created_at: string;
  updated_at?: string;
  last_activity_at?: string;
  mode?: string;
  visibility?: string;
  incident_status?: IncidentStatus;
  severity?: Severity;
  incident_type?: IncidentType;
  creator?: Actor;
  incident_role_assignments?: RoleAssignment[];
  custom_field_entries?: CustomFieldEntry[];
  incident_timestamp_values?: TimestampValue[];
  postmortem_document_url?: string;
  slack_channel_name?: string;
  call_url?: string;
  workload_minutes_total?: number;
  workload_minutes_working?: number;
  workload_minutes_late?: number;
  workload_minutes_sleeping?: number;
};

type IncidentUpdate = {
  id: string;
  incident_id: string;
  created_at: string;
  message?: string;
  new_incident_status?: IncidentStatus;
  new_severity?: Severity;
  updater?: Actor;
};

// ── Helpers ──────────────────────────────────────────────────────────

function actorName(actor?: Actor): string | undefined {
  return actor?.user?.name ?? actor?.api_key?.name ?? undefined;
}

/**
 * Severity and type filters take ULIDs, but nobody asks a question in ULIDs —
 * they ask about "SEV1". Resolve names here so the model can pass what the user
 * said. Cached for the process lifetime, per API and key (`key` is their clientKey):
 * these are configuration records that change about as often as the org
 * restructures.
 */
let severitiesCache: { key: string; value: Severity[] } | null = null;
async function getSeverities(settings: ConnectorSettings<'incidentIo'>): Promise<Severity[]> {
  const key = clientKey(incidentIoApiUrl(settings), await getApiKey(settings));
  if (severitiesCache?.key === key) return severitiesCache.value;
  const json = await incidentIoFetch<{ severities: Severity[] }>(settings, '/v1/severities');
  severitiesCache = { key, value: json.severities ?? [] };
  return severitiesCache.value;
}

let typesCache: { key: string; value: IncidentType[] } | null = null;
async function getIncidentTypes(settings: ConnectorSettings<'incidentIo'>): Promise<IncidentType[]> {
  const key = clientKey(incidentIoApiUrl(settings), await getApiKey(settings));
  if (typesCache?.key === key) return typesCache.value;
  const json = await incidentIoFetch<{ incident_types: IncidentType[] }>(settings, '/v1/incident_types');
  typesCache = { key, value: json.incident_types ?? [] };
  return typesCache.value;
}

async function resolveNames(
  requested: string[],
  load: () => Promise<Array<{ id: string; name: string }>>,
  label: string,
): Promise<string[]> {
  const available = await load();
  return requested.map((wanted) => {
    const match = available.find(
      (candidate) => candidate.name.toLowerCase() === wanted.toLowerCase(),
    );
    if (!match) {
      const names = available.map((a) => a.name).join(', ');
      throw new Error(`Unknown ${label} "${wanted}". Available: ${names || '(none)'}`);
    }
    return match.id;
  });
}

/**
 * Serialises incident.io's `field[operator]=value` filter encoding, repeating
 * the key for multiple values. Note there is no `[]` suffix — their documented
 * form is `status_category[one_of]=live`, not `status_category[one_of][]=live`.
 */
function addFilter(
  params: URLSearchParams,
  field: string,
  operator: string,
  values: string[],
): void {
  for (const value of values) {
    params.append(`${field}[${operator}]`, value);
  }
}

type ListFilters = {
  status_category?: string[];
  severity?: string[];
  incident_type?: string[];
  created_after?: string;
  created_before?: string;
  sort_by?: string;
};

async function buildListParams(filters: ListFilters, settings: ConnectorSettings<'incidentIo'>): Promise<URLSearchParams> {
  const params = new URLSearchParams();

  if (filters.status_category?.length) {
    addFilter(params, 'status_category', 'one_of', filters.status_category);
  }
  if (filters.severity?.length) {
    const ids = await resolveNames(filters.severity, () => getSeverities(settings), 'severity');
    addFilter(params, 'severity', 'one_of', ids);
  }
  if (filters.incident_type?.length) {
    const ids = await resolveNames(filters.incident_type, () => getIncidentTypes(settings), 'incident type');
    addFilter(params, 'incident_type', 'one_of', ids);
  }
  if (filters.created_after) {
    addFilter(params, 'created_at', 'gte', [filters.created_after]);
  }
  if (filters.created_before) {
    addFilter(params, 'created_at', 'lte', [filters.created_before]);
  }
  params.append('sort_by', filters.sort_by || 'created_at_newest_first');
  return params;
}

/** The compact projection used by list and stats — full incidents are large. */
function summariseIncident(incident: Incident) {
  return {
    id: incident.id,
    reference: incident.reference,
    name: incident.name,
    summary: incident.summary,
    status: incident.incident_status?.name,
    status_category: incident.incident_status?.category,
    severity: incident.severity?.name,
    incident_type: incident.incident_type?.name,
    created_at: incident.created_at,
    last_activity_at: incident.last_activity_at,
    permalink: incident.permalink,
  };
}

// ── Tool definitions ─────────────────────────────────────────────────

export const listIncidentsSchema = z.object({
  status_category: z.array(z.enum(STATUS_CATEGORIES)).optional(),
  severity: z.array(z.string()).optional(),
  incident_type: z.array(z.string()).optional(),
  created_after: z.string().optional(),
  created_before: z.string().optional(),
  limit: z.number().optional(),
  sort_by: z.enum(['created_at_newest_first', 'created_at_oldest_first']).optional(),
});

export const getIncidentSchema = z.object({
  incident: z.string(),
});

export const getIncidentUpdatesSchema = z.object({
  incident: z.string(),
  limit: z.number().optional(),
});

export const getIncidentStatsSchema = z.object({
  group_by: z.enum(GROUP_BY).optional(),
  status_category: z.array(z.enum(STATUS_CATEGORIES)).optional(),
  severity: z.array(z.string()).optional(),
  incident_type: z.array(z.string()).optional(),
  created_after: z.string().optional(),
  created_before: z.string().optional(),
});

const SEVERITY_NOTE =
  'Severity and incident type are matched by NAME and resolved to ids automatically. Names are per-organisation (they may be "Low"/"Medium"/"High", or "SEV1"/"SEV2" style) — if the name is wrong the error lists every valid one, so read that rather than guessing again.';

export const incidentIoTools = [
  {
    name: 'list_incidents',
    description:
      'List incidents from incident.io. Use whenever the user asks about incidents, outages, SEV1/SEV2s, what broke, active or recent incidents, or incident history.\n\n' +
      `Filter by \`status_category\` (${STATUS_CATEGORIES.join(', ')}), \`severity\`, \`incident_type\`, and a \`created_after\`/\`created_before\` window. ${SEVERITY_NOTE}\n\n` +
      'Category names differ from the incident.io dashboard: `live` is shown as "Active", `learning` is shown as "Post-incident" (resolved, still in review). Others match: triage, paused, closed, declined, canceled, merged. "Currently ongoing" means `live` (usually with `triage`) — NOT `learning`, which is already resolved.\n\n' +
      `IMPORTANT: with no \`status_category\` filter, incident.io excludes ${HIDDEN_BY_DEFAULT.join(', ')} incidents. That default is usually what you want, but it can hide a large number of records — pass \`status_category\` explicitly to include them, and tell the user when a total excludes them.\n\n` +
      'Returns compact summaries — call `get_incident` for the full record of any one of them.',
    input_schema: {
      type: 'object' as const,
      properties: {
        status_category: {
          type: 'array',
          items: { type: 'string', enum: [...STATUS_CATEGORIES] },
          description:
            'Status categories to include. `live` = shown as "Active" in the dashboard (ongoing), `learning` = shown as "Post-incident" (resolved, in review), `closed` = done, `triage` = not yet accepted.',
        },
        severity: {
          type: 'array',
          items: { type: 'string' },
          description:
            'Severity names as configured in this organisation, e.g. ["High"] or ["SEV1"]. Matched case-insensitively; a wrong name returns the valid list.',
        },
        incident_type: {
          type: 'array',
          items: { type: 'string' },
          description: 'Incident type names. Matched case-insensitively.',
        },
        created_after: {
          type: 'string',
          description: 'Only incidents created on or after this date (YYYY-MM-DD or ISO 8601).',
        },
        created_before: {
          type: 'string',
          description: 'Only incidents created on or before this date (YYYY-MM-DD or ISO 8601).',
        },
        limit: {
          type: 'number',
          description: `Max incidents to return (1-${MAX_LIMIT}). Default ${DEFAULT_LIMIT}.`,
        },
        sort_by: {
          type: 'string',
          enum: ['created_at_newest_first', 'created_at_oldest_first'],
          description: "Sort order. Default 'created_at_newest_first'.",
        },
      },
      required: [],
    },
  },
  {
    name: 'get_incident',
    description:
      'Fetch the full record for one incident from incident.io: summary, current status and severity, who held which role, custom fields, key timestamps, the Slack channel, and the post-mortem link if there is one.\n\n' +
      'Accepts either the incident id or its reference (e.g. "INC-123"); a reference is resolved by lookup, so pass the id when you already have it.',
    input_schema: {
      type: 'object' as const,
      properties: {
        incident: {
          type: 'string',
          description: 'Incident id, or reference such as "INC-123".',
        },
      },
      required: ['incident'],
    },
  },
  {
    name: 'get_incident_updates',
    description:
      'Fetch the status update history for one incident from incident.io — every status and severity transition, with the message and who posted it, oldest first. Use for "how did this incident unfold", escalation/de-escalation timing, or to quote what responders told stakeholders.\n\n' +
      'Accepts an incident id or reference (e.g. "INC-123").',
    input_schema: {
      type: 'object' as const,
      properties: {
        incident: {
          type: 'string',
          description: 'Incident id, or reference such as "INC-123".',
        },
        limit: {
          type: 'number',
          description: `Max updates to return (1-${MAX_LIMIT}). Default ${DEFAULT_LIMIT}.`,
        },
      },
      required: ['incident'],
    },
  },
  {
    name: 'get_incident_stats',
    description:
      'Aggregate incident counts and responder workload from incident.io over a window, grouped by one dimension. Use for "how many incidents last quarter", "SEV1s by month", "which incident type is most common", or workload/toil questions.\n\n' +
      `Group by ${GROUP_BY.join(', ')}. Accepts the same filters as \`list_incidents\`. ${SEVERITY_NOTE}\n\n` +
      'Returns per-group incident counts plus total/working/late/sleeping responder minutes, and an overall total. ' +
      `Walks up to ${MAX_STATS_PAGES * MAX_PAGE_SIZE} incidents; if the window holds more, \`complete\` is false and the counts are a floor — narrow the window and re-run.\n\n` +
      `IMPORTANT: with no \`status_category\` filter, incident.io excludes ${HIDDEN_BY_DEFAULT.join(', ')} incidents, which can be a large share of the total. The result carries a \`scope_note\` whenever that default applied — surface it rather than presenting the number as an unqualified total.\n\n` +
      'Prefer this over calling `list_incidents` and counting the results yourself.',
    input_schema: {
      type: 'object' as const,
      properties: {
        group_by: {
          type: 'string',
          enum: [...GROUP_BY],
          description: "Dimension to group by. Default 'status_category'.",
        },
        status_category: {
          type: 'array',
          items: { type: 'string', enum: [...STATUS_CATEGORIES] },
          description:
            `Restrict to these status categories. Pass all of them to include ${HIDDEN_BY_DEFAULT.join(', ')} incidents, which are otherwise excluded.`,
        },
        severity: {
          type: 'array',
          items: { type: 'string' },
          description: 'Severity names as configured in this organisation, e.g. ["High"].',
        },
        incident_type: {
          type: 'array',
          items: { type: 'string' },
          description: 'Incident type names.',
        },
        created_after: {
          type: 'string',
          description: 'Window start (YYYY-MM-DD or ISO 8601). Strongly recommended.',
        },
        created_before: {
          type: 'string',
          description: 'Window end (YYYY-MM-DD or ISO 8601).',
        },
      },
      required: [],
    },
  },
];

// ── Execution ────────────────────────────────────────────────────────

function clampLimit(limit?: number): number {
  return Math.max(1, Math.min(MAX_LIMIT, Math.floor(limit ?? DEFAULT_LIMIT)));
}

export async function executeListIncidents(args: z.infer<typeof listIncidentsSchema>, settings: ConnectorSettings<'incidentIo'>) {
  const limit = clampLimit(args.limit);
  const params = await buildListParams(args, settings);
  params.append('page_size', String(Math.min(limit, MAX_PAGE_SIZE)));

  const json = await incidentIoFetch<{ incidents: Incident[] }>(settings, '/v2/incidents', params);
  const incidents = (json.incidents ?? []).slice(0, limit);

  return {
    success: true,
    count: incidents.length,
    ...(args.status_category?.length ? {} : { scope_note: DEFAULT_SCOPE_NOTE }),
    incidents: incidents.map(summariseIncident),
  };
}

/**
 * incident.io addresses incidents by ULID, but people quote references
 * ("INC-123"). There is no lookup-by-reference endpoint, so a reference is
 * resolved by scanning recent incidents. Ids are used directly.
 */
async function resolveIncidentId(incidentRef: string, settings: ConnectorSettings<'incidentIo'>): Promise<string> {
  const looksLikeReference = /^[A-Za-z]+-\d+$/.test(incidentRef.trim());
  if (!looksLikeReference) return incidentRef;

  const wanted = incidentRef.trim().toLowerCase();
  const params = new URLSearchParams({
    page_size: String(MAX_PAGE_SIZE),
    sort_by: 'created_at_newest_first',
  });

  let after: string | undefined;
  let scannedToEnd = false;
  for (let page = 0; page < MAX_REFERENCE_SCAN_PAGES; page++) {
    const pageParams = new URLSearchParams(params);
    if (after) pageParams.append('after', after);

    const json = await incidentIoFetch<{ incidents: Incident[] }>(settings, '/v2/incidents', pageParams);
    const incidents = json.incidents ?? [];
    const match = incidents.find((i) => i.reference?.toLowerCase() === wanted);
    if (match) return match.id;
    if (incidents.length < MAX_PAGE_SIZE) {
      scannedToEnd = true;
      break;
    }
    after = incidents[incidents.length - 1]?.id;
    if (!after) {
      scannedToEnd = true;
      break;
    }
  }

  // Distinguish "scanned every incident, it isn't there" from "ran out of scan
  // budget" — the latter is an older incident, not a nonexistent one, and the
  // generic message would send an old post-mortem lookup down the wrong path.
  const scanned = MAX_REFERENCE_SCAN_PAGES * MAX_PAGE_SIZE;
  throw new Error(
    scannedToEnd
      ? `No incident found with reference "${incidentRef}". Check the reference, or pass the incident id if you have it.`
      : `Reference "${incidentRef}" was not found in the most recent ${scanned} incidents. ` +
        `It may be older than the reference-lookup window — pass the incident id directly to fetch it.`,
  );
}

export async function executeGetIncident(args: z.infer<typeof getIncidentSchema>, settings: ConnectorSettings<'incidentIo'>) {
  const id = await resolveIncidentId(args.incident, settings);
  const json = await incidentIoFetch<{ incident: Incident }>(settings, `/v2/incidents/${encodeURIComponent(id)}`);
  const incident = json.incident;

  return {
    success: true,
    incident: {
      ...summariseIncident(incident),
      updated_at: incident.updated_at,
      mode: incident.mode,
      visibility: incident.visibility,
      creator: actorName(incident.creator),
      slack_channel: incident.slack_channel_name,
      call_url: incident.call_url,
      postmortem_document_url: incident.postmortem_document_url,
      roles: (incident.incident_role_assignments ?? [])
        .filter((assignment) => assignment.assignee)
        .map((assignment) => ({
          role: assignment.role?.name,
          assignee: assignment.assignee?.name,
          email: assignment.assignee?.email,
        })),
      custom_fields: (incident.custom_field_entries ?? [])
        .map((entry) => ({
          name: entry.custom_field?.name,
          values: (entry.values ?? [])
            .map(
              (value) =>
                value.value_option?.value ??
                value.value_text ??
                value.value_link ??
                value.value_numeric,
            )
            .filter(Boolean),
        }))
        .filter((field) => field.values.length > 0),
      timestamps: (incident.incident_timestamp_values ?? [])
        .filter((entry) => entry.value?.value)
        .map((entry) => ({
          name: entry.incident_timestamp?.name,
          value: entry.value?.value,
        })),
      workload_minutes: {
        total: incident.workload_minutes_total,
        working: incident.workload_minutes_working,
        late: incident.workload_minutes_late,
        sleeping: incident.workload_minutes_sleeping,
      },
    },
  };
}

export async function executeGetIncidentUpdates(
  args: z.infer<typeof getIncidentUpdatesSchema>,
  settings: ConnectorSettings<'incidentIo'>,
) {
  const id = await resolveIncidentId(args.incident, settings);
  const limit = clampLimit(args.limit);

  // Fetch one past the limit so we can tell whether the history was truncated.
  const fetchSize = Math.min(limit + 1, MAX_PAGE_SIZE);
  const params = new URLSearchParams({
    incident_id: id,
    page_size: String(fetchSize),
  });
  // No sort_by: verified against the live org that /v2/incident_updates ignores
  // it — created_at_newest_first, created_at_oldest_first and no param all return
  // the same newest-first order. So the default is reliably newest-first, and the
  // in-code sort below is what actually guarantees the ordering.
  const json = await incidentIoFetch<{ incident_updates: IncidentUpdate[] }>(
    settings,
    '/v2/incident_updates',
    params,
  );

  // Sort newest-first defensively (the endpoint's ordering is not a documented
  // contract), then keep the newest `limit` and present them oldest-first so the
  // narrative reads in chronological order.
  const all = (json.incident_updates ?? [])
    .slice()
    .sort((a, b) => (a.created_at < b.created_at ? 1 : a.created_at > b.created_at ? -1 : 0));
  const complete = all.length <= limit;
  const updates = all.slice(0, limit).reverse();

  return {
    success: true,
    incident_id: id,
    count: updates.length,
    // False means more updates exist than were returned — this is the tail of a
    // longer history, not the whole timeline. Raise `limit` for more.
    complete,
    ...(complete
      ? {}
      : {
          truncation_note:
            `Showing the ${limit} most recent updates, oldest-first; earlier updates exist ` +
            `and are not included. Raise limit for a fuller history.`,
        }),
    updates: updates.map((update) => ({
      created_at: update.created_at,
      message: update.message,
      new_status: update.new_incident_status?.name,
      new_status_category: update.new_incident_status?.category,
      new_severity: update.new_severity?.name,
      updated_by: actorName(update.updater),
    })),
  };
}

export async function executeGetIncidentStats(
  args: z.infer<typeof getIncidentStatsSchema>,
  settings: ConnectorSettings<'incidentIo'>,
) {
  const groupBy = args.group_by ?? 'status_category';
  const params = await buildListParams({ ...args, sort_by: 'created_at_newest_first' }, settings);
  params.append('page_size', String(MAX_PAGE_SIZE));

  const collected: Incident[] = [];
  let complete = true;
  let after: string | undefined;

  for (let page = 0; page < MAX_STATS_PAGES; page++) {
    const pageParams = new URLSearchParams(params);
    if (after) pageParams.append('after', after);

    const json = await incidentIoFetch<{ incidents: Incident[] }>(settings, '/v2/incidents', pageParams);
    const incidents = json.incidents ?? [];
    collected.push(...incidents);

    if (incidents.length < MAX_PAGE_SIZE) break;
    after = incidents[incidents.length - 1]?.id;
    if (!after) break;
    // Ran the page budget out with a full page in hand: more remain.
    if (page === MAX_STATS_PAGES - 1) complete = false;
  }

  const keyOf = (incident: Incident): string => {
    switch (groupBy) {
      case 'severity':
        return incident.severity?.name ?? 'None';
      case 'incident_type':
        return incident.incident_type?.name ?? 'None';
      case 'month':
        return incident.created_at?.slice(0, 7) ?? 'Unknown';
      default:
        return incident.incident_status?.category ?? 'Unknown';
    }
  };

  type Bucket = {
    group: string;
    incident_count: number;
    workload_minutes_total: number;
    workload_minutes_working: number;
    workload_minutes_late: number;
    workload_minutes_sleeping: number;
  };

  const buckets = new Map<string, Bucket>();
  for (const incident of collected) {
    const group = keyOf(incident);
    const bucket = buckets.get(group) ?? {
      group,
      incident_count: 0,
      workload_minutes_total: 0,
      workload_minutes_working: 0,
      workload_minutes_late: 0,
      workload_minutes_sleeping: 0,
    };
    bucket.incident_count += 1;
    bucket.workload_minutes_total += incident.workload_minutes_total ?? 0;
    bucket.workload_minutes_working += incident.workload_minutes_working ?? 0;
    bucket.workload_minutes_late += incident.workload_minutes_late ?? 0;
    bucket.workload_minutes_sleeping += incident.workload_minutes_sleeping ?? 0;
    buckets.set(group, bucket);
  }

  const rows = [...buckets.values()].sort((a, b) =>
    groupBy === 'month'
      ? a.group.localeCompare(b.group)
      : b.incident_count - a.incident_count,
  );

  return {
    success: true,
    group_by: groupBy,
    total_incidents: collected.length,
    ...(args.status_category?.length ? {} : { scope_note: DEFAULT_SCOPE_NOTE }),
    // False means the page budget ran out — the counts are a floor, not a total.
    complete,
    // Self-describing alongside `complete`, the way scope_note is: a bare boolean
    // is easy to lose in a long tool-result history, so spell out the caveat.
    ...(complete
      ? {}
      : {
          truncation_note:
            `total_incidents is a floor, not a total — the ${MAX_STATS_PAGES * MAX_PAGE_SIZE}-incident ` +
            `scan ceiling was hit and older incidents are not counted. Narrow the date window ` +
            `(created_after / created_before) and re-run for an exact count.`,
        }),
    window: {
      created_after: args.created_after ?? null,
      created_before: args.created_before ?? null,
    },
    groups: rows,
  };
}
