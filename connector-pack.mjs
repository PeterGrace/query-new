import { existsSync } from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';

// The org pack whose connectors the build compiles in (<packs dir>/<name>/connectors),
// for the aliases @org-pack/connectors, @org-pack/connector-prompts and
// #org-pack/connector-config. The last is also a package.json import, which
// resolves to no-pack.ts wherever no alias applies: plain Node and tsx load
// src/lib/org-config/schema.ts, which imports it. Pack
// connectors are code, so unlike the YAML ORG_CONFIG_PACK seeds at runtime they
// are chosen at build time: CONNECTOR_PACK, a pack name or "none". Unset means
// none: a build compiles in a pack's connectors only when it names the pack.
// Shared by next.config.ts and the vitest configs.

const appRoot = fileURLToPath(new URL('./', import.meta.url));

/** Where a pack outside the app root resolves its packages from: nothing is installed next to it. */
export const appNodeModules = path.join(appRoot, 'node_modules');
const PACK_NAME = /^[a-z0-9][a-z0-9-]*$/;

/** @param {string} root @param {string} file */
function outsideRoot(root, file) {
  const rel = path.relative(root, file);
  return rel.startsWith('..') || path.isAbsolute(rel);
}

/**
 * Next decides server externals (serverExternalPackages) by resolving the request
 * from the importing file's directory through node_modules only, ignoring
 * resolve.modules. From a pack outside the app root that finds nothing, so the
 * package is bundled: a second copy beside the app's external one. Function
 * externals see bare requests from outside the root as if the app root made them.
 * @param {unknown[]} externals webpack's config.externals
 * @param {string} [root]
 */
export function externalsFromAppRoot(externals, root = appRoot) {
  return externals.map((external) => {
    if (typeof external !== 'function') return external;
    /** @param {{ context?: string, request?: string }} data @param {unknown[]} rest */
    return (data, ...rest) => {
      const { context, request } = data;
      const bare = !!request && !request.startsWith('.') && !path.isAbsolute(request);
      return external(bare && context && outsideRoot(root, context) ? { ...data, context: root } : data, ...rest);
    };
  });
}

/** @typedef {Record<string, string | undefined>} Env */

/**
 * The packs directory, as packsRoot in src/lib/org-config/pack.ts resolves it:
 * QN_PACKS_DIR (absolute, or relative to the app root), else packs/ in the app root.
 * @param {Env} [env]
 * @param {string} [root]
 */
export function connectorPacksRoot(env = process.env, root = appRoot) {
  const dir = env.QN_PACKS_DIR?.trim();
  return dir ? path.resolve(root, dir) : path.join(root, 'packs');
}

/**
 * The pack CONNECTOR_PACK names: unset means none.
 * @param {Env} [env]
 */
export function connectorPackName(env = process.env) {
  return env.CONNECTOR_PACK?.trim() || 'none';
}

/**
 * The files the three aliases resolve to, and whether they live outside the app
 * root (Next compiles TypeScript from there only with experimental.externalDir).
 * @param {Env} [env]
 * @param {string} [root]
 */
export function connectorPackFiles(env = process.env, root = appRoot) {
  const name = connectorPackName(env);
  if (name === 'none') {
    const none = path.join(root, 'src/lib/agent/connectors/no-pack.ts');
    return { connectors: none, prompts: none, config: none, external: false };
  }
  if (!PACK_NAME.test(name)) throw new Error(`CONNECTOR_PACK=${name}: not a pack name under the packs directory, or "none"`);
  const dir = path.join(connectorPacksRoot(env, root), name, 'connectors');
  const connectors = path.join(dir, 'index.ts');
  const prompts = path.join(dir, 'prompts.ts');
  const config = path.join(dir, 'config.ts');
  for (const f of [connectors, prompts, config]) {
    if (!existsSync(f)) throw new Error(`CONNECTOR_PACK=${name}: no ${f} (CONNECTOR_PACK=none builds without pack connectors)`);
  }
  return { connectors, prompts, config, external: outsideRoot(root, dir) };
}
