import { configDefaults, defineConfig } from 'vitest/config';
import { fileURLToPath } from 'node:url';
import { connectorPackFiles, connectorPackName } from './connector-pack.mjs';

const connectorPack = connectorPackFiles();
// A pack's connector tests reach its connectors through the aliases below as
// well, so they run only in a build that compiles that pack in (CONNECTOR_PACK).
const packName = connectorPackName();
const otherPacksConnectors = packName === 'none' ? 'packs/*/connectors/**' : `packs/!(${packName})/connectors/**`;

export default defineConfig({
  resolve: {
    alias: [
      { find: /^@org-pack\/connectors$/, replacement: connectorPack.connectors },
      { find: /^@org-pack\/connector-prompts$/, replacement: connectorPack.prompts },
      { find: /^#org-pack\/connector-config$/, replacement: connectorPack.config },
      { find: '@', replacement: fileURLToPath(new URL('./src', import.meta.url)) },
    ],
  },
  test: {
    environment: 'node',
    // Unit tests for pure logic modules only — no DB/network setup. Includes the
    // pure eval graders (evals/**/*.test.ts) and eval packs' unit tests
    // (packs/**/*.test.ts); the heavy agent evals are *.eval.ts and live behind
    // vitest.eval.config.ts, so they are never picked up here.
    // Component tests (*.test.tsx) opt into a DOM per file with
    // `// @vitest-environment jsdom`. packs/ holds the org packs' connector
    // code and its tests.
    include: ['src/**/*.test.ts', 'src/**/*.test.tsx', 'evals/**/*.test.ts', 'packs/**/*.test.ts'],
    exclude: [...configDefaults.exclude, otherPacksConnectors],
    globalSetup: ['vitest.global-setup.ts'],
  },
});
