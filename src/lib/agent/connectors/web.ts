import { webTools, executeFetchUrl, fetchUrlSchema } from '../tools/web';
import { builtinHealth } from './health';
import { unknownTool, type Connector } from './types';

export const webConnector: Connector = {
  type: 'web',
  tools: webTools,
  concurrencySafe: ['fetch_url'],
  promptSection: () => undefined,
  async execute(name, toolInput, { orgId }) {
    if (name !== 'fetch_url') return unknownTool(name);
    if (!orgId) return { type: 'error', error: 'fetch_url needs the run\'s org' };
    const args = fetchUrlSchema.parse(toolInput);
    return await executeFetchUrl(args, orgId);
  },
  health: builtinHealth,
};
