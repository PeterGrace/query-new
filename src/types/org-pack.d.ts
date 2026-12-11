// The build's org pack connectors, resolved by alias (connector-pack.mjs):
// <packs dir>/<CONNECTOR_PACK>/connectors (QN_PACKS_DIR, else packs/), or
// src/lib/agent/connectors/no-pack.ts.
// Declared here rather than in tsconfig paths, which Next's webpack resolves
// before its aliases, so paths would pick the module for every build.
// #org-pack/connector-config needs no declaration: package.json "imports" maps
// it to no-pack.ts, whose types it has.

declare module '@org-pack/connectors' {
  import type { PackConnector } from '@/lib/agent/connectors/pack';
  export const PACK_CONNECTORS: readonly PackConnector[];
}

declare module '@org-pack/connector-prompts' {
  import type { PackConnectorPrompts } from '@/lib/agent/prompts/pack-connectors';
  import type { ConnectorType } from '@/lib/agent/connectors/types';
  export const PACK_CONNECTOR_PROMPTS: { readonly [K in ConnectorType]?: PackConnectorPrompts };
}
