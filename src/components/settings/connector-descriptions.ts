import { PACK_CONNECTOR_CONFIG } from '#org-pack/connector-config';
import type { BuiltInIntegrationName, IntegrationName } from '@/lib/org-config/connector-form';

// What each connector on Settings → Admin → Connectors is and how the app uses
// it, in words for the admin deciding whether to set it up. Keyed by every
// built-in integration, so one added to the schema doesn't typecheck until it
// is described here; the org pack's integrations bring their own. Browser-safe:
// connector-form is imported for its type only, and the pack config imports nothing.

export interface ConnectorDescription {
  /** The service's name as people say it. */
  title: string;
  /** One sentence: what the connector gives the app. */
  summary: string;
  /** How it works in the app, one point per line. */
  howItWorks: string[];
}

const BUILT_IN_DESCRIPTIONS: Record<BuiltInIntegrationName, ConnectorDescription> = {
  dbt: {
    title: 'dbt',
    summary: 'Lets the agent read your dbt project and metrics docs on GitHub, so its SQL follows the models and definitions your team maintains.',
    howItWorks: [
      'The agent searches and reads the dbt project in the GitHub repo you name, and reads the metrics doc before writing SQL for a metric.',
      'With a dbt manifest (a path in the repo, or a CI artifact), it can trace a model upstream, and the data availability check looks at upstream models too.',
      'Used in chats, dashboards and certification reviews. Read-only: it never changes the repo.',
    ],
  },
  github: {
    title: 'GitHub',
    summary: 'Lets the agent read code in GitHub repos beyond the dbt project, such as application code or event tracking.',
    howItWorks: [
      'The agent can read files and search code in the repos you list, and only those, whatever else the token or GitHub App can reach.',
      'Useful for questions like where an event is fired or what a column means in the app.',
      'Read-only: it never changes a repo.',
    ],
  },
  linear: {
    title: 'Linear',
    summary: 'Lets the agent read Linear issues and projects, and optionally file data requests as Linear issues.',
    howItWorks: [
      'The agent can list issues, projects and teams, limited to the team keys you allow, and dashboard widgets can show Linear data.',
      "With data requests on, when a question needs data the warehouse doesn't have, the agent drafts a request. It files the draft as an issue in your request team, with your label, only after the user confirms.",
    ],
  },
  sentry: {
    title: 'Sentry',
    summary: 'Lets the agent search error events, transactions and logs in your Sentry organization.',
    howItWorks: [
      'The agent can search error events, transactions and logs to connect a change in the data to errors in the product.',
      'Project hints tell the agent which projects to look in first.',
      'Read-only.',
    ],
  },
  front: {
    title: 'Front',
    summary: 'Lets the agent read customer conversations in Front, listing recent ones from the inboxes you choose.',
    howItWorks: [
      'The agent lists recent conversations from the listed inboxes only.',
      'By id, it can read any conversation the token can see, with its messages and comments, whatever its inbox. It can also look up a contact by email and list teammates across the Front account.',
      'Dashboard widgets can show Front data.',
      'Read-only: it never replies or changes a conversation.',
    ],
  },
  mintlify: {
    title: 'Mintlify',
    summary: 'Lets the agent read analytics for your Mintlify docs site.',
    howItWorks: [
      'The agent can read page views, unique visitors, search queries, page feedback and docs assistant conversations.',
      'Dashboard widgets can show Mintlify data.',
      'Read-only.',
    ],
  },
  incidentIo: {
    title: 'incident.io',
    summary: 'Lets the agent read incidents from incident.io.',
    howItWorks: [
      'The agent can list incidents, read one with its updates, and get incident stats, for example to explain a dip in a metric.',
      'Read-only.',
    ],
  },
  stripe: {
    title: 'Stripe',
    summary: 'Lets the agent read coupon settings and discount end dates from Stripe.',
    howItWorks: [
      'The agent can list coupons, read one, and list the discounts on a subscription or customer, or every subscription using a coupon.',
      'It tells a discount that never expires from one whose end date isn\'t set, which the warehouse can\'t.',
      'Read-only: it takes a restricted key and never changes anything in Stripe.',
    ],
  },
  bolt: {
    title: 'Bolt',
    summary: "Gives the agent Bolt's tools for your Bolt projects, through Bolt's MCP server.",
    howItWorks: [
      'An admin connects Bolt with OAuth. Nothing is filled in by hand, and the tokens are stored as an org secret.',
      "The agent gets Bolt's tools as bolt_* tools, acting as the admin who connected, for whoever is chatting.",
      'By default only the tools Bolt marks read-only, in web chat only. Allow writes adds tools that change projects (web chat only); allowing Slack and MCP adds the read-only tools there too.',
    ],
  },
  mcp: {
    title: 'MCP servers',
    summary: 'Gives the agent the tools of any MCP servers you add, each under a name you choose.',
    howItWorks: [
      'For each server you give a name, an HTTPS URL and, if it needs one, a token from an org secret. OAuth servers are not supported.',
      "Each web chat run lists the server's tools, named mcp_<slug>_<tool>: the slug is the server's name lowercased, letters and digits only (\"My CRM\" gives mcp_mycrm_<tool>). A server that can't be reached leaves the run without its tools, nothing else.",
      'By default only tools the server marks read-only, in web chat only. Per server, you can allow write tools (web chat only) and Slack and MCP runs.',
    ],
  },
  slack: {
    title: 'Slack',
    summary: 'Connects your own Slack app, so the app can post to Slack and answer in Slack threads.',
    howItWorks: [
      'Scheduled queries and alerts post their results to the channels you pick, and people can get a DM when a run they asked about finishes.',
      "Replies in a scheduled post's thread are answered by the agent, for people in your org.",
      'With a data team channel set, chat answers get an Ask Data Team button that posts a link to the conversation there.',
      "Set the Request URL below in your Slack app's Event Subscriptions, so Slack sends those replies here.",
    ],
  },
};

export const CONNECTOR_DESCRIPTIONS = {
  ...BUILT_IN_DESCRIPTIONS,
  ...Object.fromEntries(Object.entries(PACK_CONNECTOR_CONFIG.integrations).map(([name, integration]) => [name, integration.description])),
} as Record<IntegrationName, ConnectorDescription>;

/** The description of connector `name`; undefined for a name this build doesn't know. */
export function connectorDescription(name: string): ConnectorDescription | undefined {
  return Object.hasOwn(CONNECTOR_DESCRIPTIONS, name) ? CONNECTOR_DESCRIPTIONS[name as IntegrationName] : undefined;
}
