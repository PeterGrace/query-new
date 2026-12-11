import {
  mintlifyTools,
  executeMintlifyGetAssistantConversations,
  executeMintlifyGetAssistantCallerStats,
  executeMintlifyGetPageViews,
  executeMintlifyGetUniqueVisitors,
  executeMintlifyGetSearchQueries,
  executeMintlifyGetFeedback,
  executeMintlifyGetFeedbackByPage,
  mintlifyGetAssistantConversationsSchema,
  mintlifyGetAssistantCallerStatsSchema,
  mintlifyGetPageViewsSchema,
  mintlifyGetUniqueVisitorsSchema,
  mintlifyGetSearchQueriesSchema,
  mintlifyGetFeedbackSchema,
  mintlifyGetFeedbackByPageSchema,
} from '../tools/mintlify';
import { columnarRows } from '@/lib/dashboards/data-sources/adapter';
import { configOrEnvHealth, unsetEnv } from './health';
import { connectorSettings } from './settings';
import { unknownTool, type Connector, type ConnectorSections, type ConnectorSettings, type ConnectorSetup } from './types';

// Rollout, this release only: a stored config with no `mintlify` section leaves
// Mintlify to its env vars, as with no config stored. A pack can't turn
// Mintlify on with projectIdRef yet: the build before this one drops that
// key, and an enabled Mintlify without a projectId fails its whole stored
// config. Once that build is out of rollback reach, packs set projectIdRef
// and this goes (an explicit `enabled: false` already stays off).
function storedWithMintlify(stored: ConnectorSections | undefined): ConnectorSections | undefined {
  return stored?.integrations.mintlify ? stored : undefined;
}

// The rollout's env is the deployment org's: another org's Mintlify is its own section or off.
function mintlifySettings(connectors: ConnectorSetup): ConnectorSettings<'mintlify'> {
  return storedWithMintlify(connectors.config) || !connectors.deploymentEnv ? connectorSettings(connectors, 'mintlify') : { source: 'env' };
}

export const mintlifyConnector: Connector = {
  type: 'mintlify',
  tools: mintlifyTools,
  concurrencySafe: [
    'mintlify_get_assistant_conversations',
    'mintlify_get_assistant_caller_stats',
    'mintlify_get_page_views',
    'mintlify_get_unique_visitors',
    'mintlify_get_search_queries',
    'mintlify_get_feedback',
    'mintlify_get_feedback_by_page',
  ],
  promptSection: () => undefined,
  async execute(name, toolInput, { connectors }) {
    const settings = mintlifySettings(connectors);
    switch (name) {
      case 'mintlify_get_assistant_conversations':
        return { type: 'data', data: await executeMintlifyGetAssistantConversations(mintlifyGetAssistantConversationsSchema.parse(toolInput), settings) };
      case 'mintlify_get_assistant_caller_stats':
        return { type: 'data', data: await executeMintlifyGetAssistantCallerStats(mintlifyGetAssistantCallerStatsSchema.parse(toolInput), settings) };
      case 'mintlify_get_page_views':
        return { type: 'data', data: await executeMintlifyGetPageViews(mintlifyGetPageViewsSchema.parse(toolInput), settings) };
      case 'mintlify_get_unique_visitors':
        return { type: 'data', data: await executeMintlifyGetUniqueVisitors(mintlifyGetUniqueVisitorsSchema.parse(toolInput), settings) };
      case 'mintlify_get_search_queries':
        return { type: 'data', data: await executeMintlifyGetSearchQueries(mintlifyGetSearchQueriesSchema.parse(toolInput), settings) };
      case 'mintlify_get_feedback':
        return { type: 'data', data: await executeMintlifyGetFeedback(mintlifyGetFeedbackSchema.parse(toolInput), settings) };
      case 'mintlify_get_feedback_by_page':
        return { type: 'data', data: await executeMintlifyGetFeedbackByPage(mintlifyGetFeedbackByPageSchema.parse(toolInput), settings) };
      default:
        return unknownTool(name);
    }
  },
  dataSources: [
    {
      tool: 'mintlify_get_page_views',
      execute: (args, connectors) => executeMintlifyGetPageViews(mintlifyGetPageViewsSchema.parse(args), mintlifySettings(connectors)),
      normalize: columnarRows,
      pushDown: { date_from: 'scalar', date_to: 'scalar' },
    },
    {
      tool: 'mintlify_get_unique_visitors',
      execute: (args, connectors) => executeMintlifyGetUniqueVisitors(mintlifyGetUniqueVisitorsSchema.parse(args), mintlifySettings(connectors)),
      normalize: columnarRows,
      pushDown: { date_from: 'scalar', date_to: 'scalar' },
    },
  ],
  health: async (stored, deploymentEnv) =>
    deploymentEnv
      ? configOrEnvHealth(storedWithMintlify(stored), 'mintlify', () => unsetEnv('MINTLIFY_TOKEN', 'MINTLIFY_PRODUCT_ID'), true)
      : configOrEnvHealth(stored, 'mintlify', () => [], false),
};
