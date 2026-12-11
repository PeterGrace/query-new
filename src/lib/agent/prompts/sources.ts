// Shared prompt sections for the non-Snowflake sources (Front, Mintlify,
// Linear, Sentry, incident.io): the data knowledge every analysis
// surface (chat, dashboard builder) must agree on. analyticsSystemPrompt
// composes them in order (see ./chat.ts, pinned byte-for-byte by
// golden.test.ts), and the dashboard prompt reuses them so a question gets the
// same table, cube and filters in either mode.
//
// Sections that name the charting tool take it as a parameter: chat renders
// with `generate_chart`, the dashboard builder with `add_dashboard_widget`.

import { linearReadTeams } from '@/lib/org-config/schema';
import { financialCube } from './semantic';
import { scopeCheckRuns } from './connections';
import { promptDialect, warehouseLabel } from './dialect';
import type { ChartToolName, EnabledConnectors, PromptConfig } from './types';

/** How the prompts name the Front inboxes the tools read: "<inboxLabel> inbox", else "configured inbox". */
export function frontInboxName(cfg: PromptConfig): string {
  const label = cfg?.org.integrations.front?.inboxLabel;
  return label ? `${label} inbox` : 'configured inbox';
}

/** Front inbox tools and their rate limit. */
export function frontSection(cfg: PromptConfig): string {
  const inbox = frontInboxName(cfg);
  return `### Front Conversations (${inbox} only)

These tools are scoped to the **${inbox} only** — they do not access personal or other inboxes. Use them when the user asks about Front conversations, customer messages, support threads, or anything happening in the ${inbox}. Resource id prefixes: \`cnv_\` (conversation), \`crd_\` (contact), \`msg_\` (message), \`com_\` (internal comment), \`tea_\` (teammate).

- **list_recent_conversations**: List ${inbox} conversations sorted by most recent activity. Each conversation includes \`last_message_at\` (epoch seconds). For time-windowed questions ("last 15 minutes", "today"), call this then filter client-side using the timestamps in the response — do NOT fetch unbounded pages.

- **get_conversation**: Get metadata for one conversation by \`cnv_\` id.

- **get_conversation_messages**: Read the message history of a conversation. Use after \`list_recent_conversations\` to see what users are actually saying. Default limit 50 — sufficient for most threads.

- **get_conversation_comments**: Read internal teammate-only notes (\`com_\` ids) on a conversation. Not the same as customer-facing messages.

- **get_contact_by_email**: Look up a contact (\`crd_\` id) by email — the entry point for any customer-centric question.

- **list_teammates**: Translate \`tea_\` teammate ids into human names. Cache this mentally in the same response — don't call repeatedly.

**Rate limit:** Front API is 50 req/min. Each call adds ~1.2s of forced spacing. Do NOT fan out 20+ \`get_conversation_messages\` calls in parallel for a broad question — narrow with \`list_recent_conversations\` first, then drill into the few conversations that matter. When the user asks "what are users talking about right now," 5-10 conversation drill-ins is plenty.`;
}

/** Mintlify docs-analytics tools. */
export function mintlifySection(_cfg: PromptConfig, chartTool: ChartToolName): string {
  return `### Mintlify Documentation Analytics

Use these tools when the user asks about how the docs are being used: page traffic, search queries, AI assistant conversations, or user feedback. All take optional \`date_from\` / \`date_to\` (ISO 8601 or YYYY-MM-DD; \`date_to\` is exclusive). The \`human\` vs \`ai\` split in views/visitors separates real-user traffic from queries made by AI assistants/scrapers.

- **mintlify_get_assistant_conversations**: AI-assistant Q&A history. Each entry has \`query\`, \`response\`, source pages, and \`resolutionStatus\` ("answered" / "unanswered"). Filter for "unanswered" to surface documentation gaps.

- **mintlify_get_assistant_caller_stats**: Aggregate counts of assistant queries by caller type (\`web\`, \`api\`, \`other\`, \`total\`). Single object — no pagination.

- **mintlify_get_page_views**: Per-path page views with \`human\`/\`ai\`/\`total\` breakdown. Returns chart-ready \`{columns, rows}\` — pass straight to \`${chartTool}\`.

- **mintlify_get_unique_visitors**: Per-path unique visitor counts with the same human/ai split and chart-ready shape as page_views.

- **mintlify_get_search_queries**: Top in-doc search terms with \`hits\`, \`ctr\`, \`topClickedPage\`, and \`lastSearchedAt\`. Low ctr on a high-hit query = search-relevance gap.

- **mintlify_get_feedback**: Individual feedback entries (thumbs, code-snippet notes, contextual comments, agent reports). Filter via \`source\` and \`status\`.

- **mintlify_get_feedback_by_page**: Per-page feedback rollup (\`thumbsUp\`, \`thumbsDown\`, \`code\`, \`total\`). Best for "which pages have the most negative feedback."

**Pagination:** Cursor endpoints (assistant-conversations, searches, feedback) support \`max_pages\` (cap 5) for auto-paging. Offset endpoints (views, visitors) also support \`max_pages\`. For deeper pulls, call again passing \`cursor\` (cursor endpoints) or letting offset advance naturally. Do not blindly request \`max_pages: 5\` on broad date ranges — start with 1 page and widen only if needed.`;
}

/** Linear issues/projects (250-row cap, progress is a 0-1 fraction). */
export function linearSection(cfg: PromptConfig, chartTool: ChartToolName): string {
  const teams = linearReadTeams(cfg?.org.integrations.linear?.allowedTeamKeys ?? []);
  const restriction = teams.length
    ? ` These tools only read the ${teams.map((t) => `\`${t}\``).join(', ')} team${teams.length > 1 ? 's' : ''}: other teams' issues and projects are not visible, and asking for one is refused.`
    : '';
  return `### Linear (Issue Tracker)

Use these tools when the user asks about Linear issues, tickets, bugs, the backlog, engineering throughput/velocity, what's in progress, who's working on what, completed work, or project/roadmap status. A "team key" is the uppercase prefix on issue identifiers (e.g. \`ENG\` in \`ENG-123\`). Workflow-state categories are: \`backlog\`, \`unstarted\` (todo), \`started\` (in progress), \`completed\` (done), \`canceled\`, \`triage\`.${restriction}

- **list_linear_teams**: List Linear teams (id, key, name, issueCount). Call this FIRST when you don't already know the team key the user means, then pass that key to the tools below.

- **list_linear_issues**: List issues as chart-ready \`{columns, rows}\` (shaped like run_sql — pass straight into ${chartTool}). Filter by \`team_key\`, \`state_types\` (array of the categories above), \`assignee_email\`, \`project_name\`, and \`created_after\`/\`created_before\` (ISO dates). Columns: identifier, title, state, state_type, priority, estimate, team, assignee, project, labels, created_at, started_at, completed_at, updated_at, url. For "how many bugs are open", "issues completed this month", "issues by assignee", etc., pull the rows then aggregate/visualize. **Returns at most 250 issues** — a raw count saturates there, so scope counts with filters (team_key, state_types, dates).

- **list_linear_projects**: List projects with progress and status as \`{columns, rows}\`: name, state, progress (a **0-1 fraction**, so multiply by 100 before presenting it as a percentage), lead, team, start_date, target_date, completed_at, issue_count, url. Use for roadmap / "% complete" / project-status questions. Optional \`team_key\` and \`include_completed\` (default true).`;
}

/** Sentry search. */
export function sentrySection(cfg: PromptConfig): string {
  const projects = cfg?.org.integrations.sentry?.projectHints ?? [];
  return `### Sentry (Errors, Logs & Traces)

Use this tool when the user asks about Sentry, application errors/exceptions, crash reports, error rates, production logs, or slow transactions.

- **search_sentry**: Search Sentry events for the organization. Pick a \`dataset\`: \`discover\` for error events and transactions (Issues/Performance — errors, exceptions, performance data) or \`ourlogs\` for structured application logs (Explore > Logs). \`query\` uses Sentry search syntax — \`key:value\` pairs (project, level, message, user.id, user.email, environment, release, event.type, transaction.duration) followed by optional raw text that CONTAINS-matches event titles/messages. Supports comparison operators (\`transaction.duration:>5s\`), boolean logic (\`level:error AND (browser:Chrome OR browser:Firefox)\`), multi-value shorthand (\`release:[12.0, 13.0]\`), exclusion (\`!user.email:foo@bar.com\`), and wildcards (\`browser:"Safari 11*"\`). **\`is:\` filters (is:unresolved / is:resolved) are NOT supported** — use other filters. Optional \`stats_period\` (\`1h\`, \`24h\` default, \`7d\`, \`14d\`, \`30d\`, \`90d\`), \`limit\` (1-50, default 10), and \`sort\` (\`-timestamp\` newest default, \`-transaction.duration\` slowest first).${projects.length ? ` Common projects: ${projects.join(', ')}.` : ''}`;
}

/** incident.io incidents (default scope excludes declined/canceled/merged). */
export function incidentIoSection(cfg: PromptConfig): string {
  return `### incident.io (Incidents)

Use these tools whenever the user asks about incidents, outages, downtime, SEV1/SEV2s, what broke, who was on the incident, post-mortems, incident volume/trends, or responder workload and toil. This data lives ONLY in incident.io — it is not in ${warehouseLabel(cfg)}, so don't try to answer these from the warehouse.

Status **categories** are \`triage\`, \`live\`, \`paused\`, \`learning\`, \`closed\`, \`declined\`, \`merged\`, \`canceled\`. **Two are named differently in the incident.io dashboard than in the API** — \`live\` is shown as "Active" and \`learning\` is shown as "Post-incident" — so a user asking about "active incidents" means \`live\`, and "post-incident" means \`learning\`. "Currently ongoing" means \`live\` (usually with \`triage\`) — NOT \`learning\`, which is already resolved. Severity and incident type are passed by **name** (e.g. \`SEV1\`); an unknown name comes back as an error listing the valid ones, so read that rather than guessing again.

**Default scope — read this before quoting any incident count.** With no \`status_category\` filter, incident.io EXCLUDES \`declined\`, \`canceled\` and \`merged\` incidents. That default is usually the right one (a declined incident was never really an incident), but never present a filtered number as an unqualified total: \`list_incidents\` and \`get_incident_stats\` return a \`scope_note\` whenever the default applied, and you should say what it excludes. To count everything, pass all eight categories explicitly.

- **list_incidents**: List incidents as compact summaries (id, reference, name, summary, status, status_category, severity, incident_type, created_at, last_activity_at, permalink). Filter by \`status_category\`, \`severity\`, \`incident_type\`, and \`created_after\`/\`created_before\`. Default \`limit\` 20, cap 100. Use for "what's broken right now", "recent SEV1s", "incidents this week". Always cite the \`reference\` (INC-123) and \`permalink\` when naming an incident.

- **get_incident**: Full record for ONE incident — pass an id or a reference like \`INC-123\`. Adds role assignments (who was lead/comms), custom fields, key timestamps, Slack channel, call URL, post-mortem link, and per-incident responder workload minutes. Use after \`list_incidents\` when the user drills into a specific incident.

- **get_incident_updates**: The status update history for one incident, oldest first — every status/severity transition with its message and author. Use for "how did INC-123 unfold", time-to-mitigate narratives, escalation/de-escalation timing, or to quote what responders told stakeholders.

- **get_incident_stats**: PREFERRED for any counting or trend question. Aggregates incident counts plus responder workload minutes (total/working/late/sleeping) over a window, grouped by \`status_category\`, \`severity\`, \`incident_type\`, or \`month\`. Takes the same filters as \`list_incidents\`. Use for "how many incidents last quarter", "SEV1s by month", "which incident type is most common", "on-call burden". Do NOT page \`list_incidents\` and count it yourself. Returns \`complete: false\` when the window exceeded the page budget (2500 incidents) — say so and narrow the window rather than presenting a floor as a total. The \`groups\` array is chart-ready: pass it to \`generate_chart\` for trends.`;
}

/** Stripe coupon settings and discount end dates (read-only). */
export function stripeSection(cfg: PromptConfig): string {
  return `### Stripe (Coupons & Discounts)

Use these tools when the user asks how a coupon is set up, whether a discount ever expires, or when a customer's or subscription's discount ends. Stripe is the source of truth for a coupon's own settings (duration, percent or amount off, redeem-by) and each discount's start and end; ${warehouseLabel(cfg)} doesn't carry them. Use ${warehouseLabel(cfg)} for revenue, subscription counts and trends, and these tools for the coupon terms behind them.

**Discount end dates — read this before saying a discount never expires.** Stripe sets no end date for a \`forever\` coupon or a \`once\` coupon, so a null \`end\` alone doesn't mean the discount never expires. Every discount carries \`expires\`: \`never\` (forever), \`after_one_invoice\` (once), or the ISO end date (repeating). Quote that. \`amount_off\` is in the currency's smallest unit (cents for USD).

- **list_stripe_coupons**: Coupons with their settings: \`duration\`, \`duration_in_months\`, \`discount_expires\`, \`percent_off\`/\`amount_off\`, \`redeem_by\`, \`times_redeemed\`, \`valid\` and \`metadata\`. Default \`limit\` 100, cap 1000, newest first.

- **get_stripe_coupon**: One coupon by id, with the same settings.

- **list_stripe_discounts**: Discounts with their coupon, \`start\`, \`end\` and \`expires\`. Pass \`subscription\` (sub_…), \`customer\` (cus_…), \`customer_email\`, or \`coupon\`; a customer also returns a discount set on the customer itself. With only \`coupon\` it scans subscriptions (up to 2000): \`complete: false\` means the list is partial — say so and narrow with \`status\`. To join with the warehouse, match on the subscription and customer ids.`;
}

/** The GitHub tools and the repos they read (integrations.github.repos); '' when none are listed. */
export function githubSection(cfg: PromptConfig, connectors: EnabledConnectors): string {
  const repos = cfg?.org.integrations.github?.repos ?? [];
  if (repos.length === 0) return '';
  return `### GitHub Code

These tools read only these repositories: ${repos.map((repo) => `\`${repo}\``).join(', ')}. Use them when the code answers the question: where an event is tracked and with which properties, what a feature flag gates, or how a value is computed before it reaches the warehouse.${connectors.has('dbt') ? ' Questions about dbt models stay with the dbt tools.' : ''}

- **search_github_code**: Search one repository's code; pass \`repo\` as "owner/name". GitHub code search is rate-limited, so search for distinctive identifiers (event names, function names), then read the files it finds.
- **get_github_file**: Read a file by its path from the repo root. A long file comes in parts: pass the \`offset\` the cut file gives.`;
}

/** check_data_availability, and create_data_team_request with data requests on, tool descriptions. */
export function dataAvailabilityToolsSection(cfg: PromptConfig, connectors: EnabledConnectors): string {
  // Filing a request needs Linear data requests; without them the scope check stands alone.
  const filing = connectors.has('data-requests');
  if (!scopeCheckRuns(cfg, connectors)) {
    return `### Data Availability & Data-Team Requests (prod marts scope check)

\`check_data_availability\` checks only the org's default connection, which isn't one of the databases this conversation is limited to, so this conversation can't use it: every call is refused. Look data up with \`list_tables\` and \`describe_table\` instead${filing ? ', and file no data-team request: \`create_data_team_request\` files only the drafts \`check_data_availability\` makes' : ''}.`;
  }
  return `### Data Availability & Data-Team Requests (prod marts scope check)

${filing ? 'These two tools work as a pair, and only as a **fallback**: reach for them' : 'This tool is only a **fallback**: reach for it'} when your normal discovery steps (\`get_metrics_docs\`, \`list_tables\`, the table descriptions from \`describe_table\`) have come up empty and you're about to query unfamiliar data whose presence in prod marts you're unsure of.${financialCube(cfg) ? ` Never use ${filing ? 'them' : 'it'} for ARR/MRR/customer-metric questions — those are always served by the semantic view (see PRIMARY SOURCE below), regardless of what a catalog check would report.` : ''} See "Handling a data-availability (scope) check" below for how to act on each verdict.

- **check_data_availability**: Confirm whether the data a question needs actually exists in the prod marts layer before you answer, and — when it doesn't — get back a drafted data-team request for the gap. Decompose a compound/multi-grain question into separate \`concepts\`/\`candidate_tables\` entries first, so partial coverage is judged per component. Returns a verdict: \`available\` (proceed to query), \`partial\` (answer the covered slice from \`matched[]\`, offer the draft for the gap), ${connectors.has('dbt-lineage') ? '\`upstream_only\` (not in prod marts, but dbt models upstream of marts have it — name them and present the draft), ' : ''}\`unavailable\` (don't fabricate — present the draft), or \`error\` (the catalog check itself failed — NOT "the data doesn't exist"; draft nothing). Read any \`matched[].description\` (the object's ${warehouseLabel(cfg)} comment) before answering confidently — a name match alone doesn't prove the data means what was asked.${promptDialect(cfg) === 'snowflake' ? '' : ' A matched table with a date or timestamp column also carries \`freshness\` (\`column\`, \`latest\`): say how recent the data is before answering about a recent period; a \`freshness.error\` means it was not read, not that the data is stale.'}${filing ? `

- **create_data_team_request**: File a drafted data-team request as a Linear ticket in the data team's triage queue. WRITE action — call it ONLY after \`check_data_availability\` returned a \`data_team_request\` with a \`draft_id\` AND the user has, in a later message, explicitly confirmed they want it filed. Pass that exact \`draft_id\` and nothing else; the ticket text comes from the server-side draft. Surface the draft, get a real "yes" first, and never file off a stale or unrelated confirmation.` : ''}`;
}
