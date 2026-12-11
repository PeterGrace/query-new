import type { PackConnector, PackConnectorConfig } from './pack';
import type { PackConnectorPrompts } from '../prompts/pack-connectors';
import type { ConnectorType } from './types';

// What @org-pack/connectors, @org-pack/connector-prompts and
// #org-pack/connector-config resolve to with CONNECTOR_PACK=none
// (connector-pack.mjs): a build with no pack connectors. The last also where no
// alias applies (package.json "imports"), so this module imports types only:
// plain Node loads it. Types of the first two: src/types/org-pack.d.ts.

export const PACK_CONNECTORS: readonly PackConnector[] = [];

export const PACK_CONNECTOR_PROMPTS: { readonly [K in ConnectorType]?: PackConnectorPrompts } = {};

export const PACK_CONNECTOR_CONFIG: PackConnectorConfig = { integrations: {}, dashboardSurface: [] };
