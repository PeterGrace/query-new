import type { PackConnector } from '@/lib/agent/connectors/pack';
import { configOrEnvHealth, unsetEnv } from '@/lib/agent/connectors/health';
import { columnarRows } from '@/lib/dashboards/data-sources/adapter';
import { unknownTool, type Connector, type ConnectorType, type IntegrationKey } from '@/lib/agent/connectors/types';

// A neutral org pack's connectors, for tests of where the app puts any pack's
// connectors (tool lists, prompts, dashboard sources), whatever pack the build
// compiles in: vi.mock('@org-pack/connectors', () => import('…/__fixtures__/example-pack-connectors')),
// with #org-pack/connector-config mocked by ./example-pack-config.ts, whose
// exampleDb integration turns it on (or EXAMPLE_DB_URL with no config stored).
// Its prompt text: ./example-pack-prompts.ts. It runs nothing.

export const exampleDbConnector: Connector = {
  type: 'example-db' as ConnectorType,
  tools: [
    {
      name: 'query_example_db',
      description: 'Run a read-only SQL query against the example database.',
      input_schema: { type: 'object', properties: { sql: { type: 'string', description: 'A SELECT statement.' } }, required: ['sql'] },
    },
  ],
  concurrencySafe: ['query_example_db'],
  promptSection: () => undefined,
  async execute(name) {
    if (name !== 'query_example_db') return unknownTool(name);
    return { type: 'data', data: { columns: [], rows: [] } };
  },
  dataSources: [{ tool: 'query_example_db', execute: async () => ({ columns: [], rows: [] }), normalize: columnarRows }],
  health: async (stored, deploymentEnv) => configOrEnvHealth(stored, 'exampleDb' as IntegrationKey, () => unsetEnv('EXAMPLE_DB_URL'), deploymentEnv),
};

export const PACK_CONNECTORS: readonly PackConnector[] = [{ connector: exampleDbConnector, after: 'web' }];
