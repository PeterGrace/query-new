import { PACK_CONNECTOR_CONFIG } from '#org-pack/connector-config';
import type { BuiltInIntegrationName, IntegrationName } from './connector-form';

// The setup steps Settings → Admin → Connectors shows for each integration:
// what to do in the vendor's app, then which fields to fill in here. A Record,
// so an integration added to the schema without steps fails the typecheck; the
// org pack's integrations bring their own. Text between backticks renders as code.

const TEST_THEN_SAVE = 'Click Test, then Save.';

/**
 * The GitHub App or token steps the dbt and github connectors share. Each
 * names its own key secret: with one name, an admin who creates an App for
 * each would Rotate the first App's key when saving the second.
 */
function githubAuthSteps(permissions: string, keySecretName: string): string[] {
  return [
    `Preferred: in GitHub, create a GitHub App owned by your organization (organization Settings → Developer settings → GitHub Apps → New GitHub App). Set Repository permissions → ${permissions}, leave everything else at No access, and uncheck Webhook → Active.`,
    'Install the App on the repos the agent should read.',
    'On the App\'s page, note the App ID. Under Private keys, click Generate a private key; a `.pem` file downloads.',
    `Next to \`privateKeyRef\`, click New secret, name it \`${keySecretName}\`, and click Load from file to pick the \`.pem\`. Then in the YAML tab, set \`appId\` to the App ID. Leave \`installationId\` unset: it is looked up from the repo.`,
    `Instead of an App, you can use a fine-grained personal access token with your organization as resource owner, limited to these repos, with ${permissions}. Save it with New secret next to \`tokenRef\`.`,
  ];
}

const BUILT_IN_SETUP_STEPS: Record<BuiltInIntegrationName, readonly string[]> = {
  dbt: [
    ...githubAuthSteps('Contents: Read-only (add Actions: Read-only if you set `manifestArtifact`)', 'DBT_GITHUB_APP_PRIVATE_KEY'),
    'Set `repo` to the repo holding the dbt project, as `owner/name`, and `root` to the project\'s path inside it, e.g. `dbt_project/`.',
    'Optional: set `metricsDocPath` to your metrics definitions doc, and `manifestPath` or `manifestArtifact` to where a built `manifest.json` lives, for lineage.',
    TEST_THEN_SAVE,
  ],
  github: [
    ...githubAuthSteps('Contents: Read-only', 'GITHUB_APP_PRIVATE_KEY'),
    'Set `repos` to the repos the agent may read, as `owner/name`. The tools read only these, whatever else the App or token can reach.',
    TEST_THEN_SAVE,
  ],
  linear: [
    'In Linear, go to Settings → Account → Security & Access and create a personal API key. Give it Read access (plus Create issues if you turn on `enableDataRequests`). The key reads as its owner, so consider creating it from a service account.',
    'Copy the key (it starts with `lin_api_`). Linear shows it only once.',
    'Next to `apiKeyRef`, click New secret, name it `LINEAR_API_KEY`, and paste the key.',
    'Optional: set `allowedTeamKeys` to the team keys the agent may read, e.g. `ENG` (the prefix of issue IDs). Empty means every team the key can read.',
    'Optional: to let the agent file data requests, turn on `enableDataRequests` and set `requestTeamKey` and `requestLabel`. The label must already exist in Linear.',
    TEST_THEN_SAVE,
  ],
  sentry: [
    'In Sentry, go to Settings → Developer Settings → Custom Integrations → Create New Integration → Internal Integration. An internal integration isn\'t tied to a personal account, so it keeps working if that account changes.',
    'Name it, e.g. `query.new`. Set these permissions to Read: Project, Issue & Event, Organization. Leave everything else at No Access, and save.',
    'On the new integration\'s page, scroll to Tokens at the bottom. If none is listed, click New Token. Copy the token.',
    'Next to `tokenRef`, click New secret, name it `SENTRY_TOKEN`, and paste the token. Saving the secret picks it in `tokenRef`.',
    'Set `orgSlug` to your Sentry organization\'s slug: the `<slug>` in `https://<slug>.sentry.io`, also under Settings → General Settings.',
    'Leave `apiUrl` empty for an organization hosted in the US: it defaults to `https://us.sentry.io/api/0`. For one hosted in the EU, set it to `https://de.sentry.io/api/0`.',
    'Optional: list the project slugs the agent should look at first in `projectHints`.',
    TEST_THEN_SAVE,
  ],
  front: [
    'In Front, go to Settings → Developers → API tokens (admins only) and create a token with read-only access to the shared resources that hold the inboxes the agent should read.',
    'Next to `tokenRef`, click New secret, name it `FRONT_TOKEN`, and paste the token.',
    'Set `inboxIds` to those inboxes\' API IDs, e.g. `inb_abc12`. Front\'s List inboxes API (`GET https://api2.frontapp.com/inboxes`, with the token) returns them.',
    'Optional: set `inboxLabel` to how the agent should refer to them, e.g. `Support`. If your Front plan\'s rate limit is low, set `minRequestSpacingMs` in the YAML tab.',
    TEST_THEN_SAVE,
  ],
  mintlify: [
    'In the Mintlify dashboard, go to Settings → API keys and create an admin API key (it starts with `mint_`). Analytics need a Pro or Enterprise plan.',
    'Next to `tokenRef`, click New secret, name it `MINTLIFY_TOKEN`, and paste the key.',
    'Set `projectId` to the project ID shown on the same API keys page.',
    TEST_THEN_SAVE,
  ],
  stripe: [
    'In Stripe, go to Developers → API keys and click Create restricted key. Give it Read on Coupons, Customers and Subscriptions, and None on everything else. A secret key (`sk_…`) is refused.',
    'Copy the key (`rk_…`), then next to `apiKeyRef`, click New secret, name it `STRIPE_RESTRICTED_KEY`, and paste it.',
    TEST_THEN_SAVE,
  ],
  incidentIo: [
    'In incident.io, go to Settings → API keys and click Add new. Give it only view permissions: incidents and incident data, severities and incident types. Every user\'s incident questions read through this key, so keep it read-only.',
    'Copy the key, then next to `apiKeyRef`, click New secret, name it `INCIDENT_IO_API_KEY`, and paste it.',
    'Leave `apiUrl` empty: it defaults to `https://api.incident.io`.',
    TEST_THEN_SAVE,
  ],
  bolt: [
    'Click Connect Bolt and sign in to Bolt as the account the agent should act as. Runs see and change that account\'s projects.',
    'Allow access. You come back here with the connector turned on.',
    'Optional: click Edit to turn on `allowWrites` (tools that create and publish projects, web chat only) or `allowSlackAndMcp` (read-only tools in Slack and MCP runs).',
  ],
  mcp: [
    'Find the server\'s Streamable HTTP endpoint (https), e.g. `https://mcp.example.com/mcp`. Servers that only accept OAuth aren\'t supported.',
    'Click Add server, then give it a Name (its letters and digits name the tools, `mcp_<name>_*`) and its URL.',
    'If the server needs a token, click New secret next to Credential and paste it. It is sent as `Authorization: Bearer`, unless you set Header, e.g. `X-API-Key`.',
    'Click Test server to check it connects and to see its tools. Leave Allow write tools off unless the agent should run tools that change data.',
    TEST_THEN_SAVE,
  ],
  slack: [
    'Create a Slack app for your workspace at https://api.slack.com/apps (From scratch).',
    'Under OAuth & Permissions → Bot Token Scopes, add `chat:write`, `chat:write.public`, `im:write`, `files:write`, `channels:read`, `groups:read`, `channels:history`, `groups:history`, `users:read` and `users:read.email`. Then click Install to Workspace.',
    'Copy the Bot User OAuth Token (`xoxb-…`). Next to `botTokenRef`, click New secret, name it `SLACK_BOT_TOKEN`, and paste it.',
    'Under Basic Information → App Credentials, copy the Signing Secret. Next to `signingSecretRef`, click New secret, name it `SLACK_SIGNING_SECRET`, and paste it. Whoever holds it can run the agent as any member, so guard it like an admin credential.',
    'Click Test, then Save. Save before the next step: Slack checks the Request URL with a request signed with this secret.',
    'In the Slack app, turn on Event Subscriptions and paste the Request URL shown on this card. Under Subscribe to bot events, add `message.channels` and `message.groups`, then save.',
    'Invite the app into each channel it should answer in: type `/invite @<app name>` there. Slack sends the app only messages from channels it is a member of, so replies elsewhere go unanswered, even though `chat:write.public` lets it post there.',
    'Optional: to show Ask Data Team under chat answers, set `dataTeamChannelId` to the ID of the channel those requests should go to (at the bottom of the channel\'s details in Slack) and `dataTeamChannelName` to its name without the "#". Invite the app there if the channel is private.',
  ],
};

export const CONNECTOR_SETUP_STEPS = {
  ...BUILT_IN_SETUP_STEPS,
  ...Object.fromEntries(Object.entries(PACK_CONNECTOR_CONFIG.integrations).map(([name, integration]) => [name, integration.setupSteps])),
} as Record<IntegrationName, readonly string[]>;
