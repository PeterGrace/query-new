import { sentryTools, executeSearchSentry, searchSentrySchema } from '../tools/sentry';
import { configOrEnvHealth, unsetEnv } from './health';
import { connectorSettings } from './settings';
import { unknownTool, type Connector } from './types';

/** Errors, logs and traces. */
export const sentryConnector: Connector = {
  type: 'sentry',
  tools: sentryTools,
  concurrencySafe: ['search_sentry'],
  promptSection: () => undefined,
  async execute(name, toolInput, { connectors }) {
    if (name !== 'search_sentry') return unknownTool(name);
    return { type: 'data', data: await executeSearchSentry(searchSentrySchema.parse(toolInput), connectorSettings(connectors, 'sentry')) };
  },
  health: async (stored, deploymentEnv) => configOrEnvHealth(stored, 'sentry', () => unsetEnv('SENTRY_PAT', 'SENTRY_ORG_SLUG'), deploymentEnv),
};
