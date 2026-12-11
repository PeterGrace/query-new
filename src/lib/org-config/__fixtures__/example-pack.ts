import type { PackConnectorConfig } from '@/lib/agent/connectors/pack';
import type { ConnectorType } from '@/lib/agent/connectors/types';
import { PACK_CONNECTOR_CONFIG as EXAMPLE_PACK_CONFIG } from './example-pack-config';

// A whole neutral org pack's connector modules in one, for tests of what the app
// does with any pack's connectors, whatever pack the build compiles in. Mock all
// three aliases with it:
//   vi.mock('@org-pack/connectors', () => import('@/lib/org-config/__fixtures__/example-pack'));
//   vi.mock('@org-pack/connector-prompts', () => import('@/lib/org-config/__fixtures__/example-pack'));
//   vi.mock('#org-pack/connector-config', () => import('@/lib/org-config/__fixtures__/example-pack'));
// One module, not three: with CONNECTOR_PACK=none the three aliases are the
// same file (no-pack.ts), so the last mock of it wins. Its connector, example-db,
// is on the dashboard surface after web, as a pack places a connector with data sources.

export { exampleDbConnector, PACK_CONNECTORS } from './example-pack-connectors';
export { PACK_CONNECTOR_PROMPTS } from './example-pack-prompts';

export const PACK_CONNECTOR_CONFIG: PackConnectorConfig = {
  ...EXAMPLE_PACK_CONFIG,
  dashboardSurface: [{ connector: 'example-db' as ConnectorType, after: 'web' }],
};
