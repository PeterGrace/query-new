import { readFileSync } from 'node:fs';
import path from 'node:path';
import { parseOrgConfigFiles, type OrgConfigFiles } from './loader';
import type { OrgConfig } from './schema';

// Server-only: org config packs on disk (<packs dir>/<name>/{org.yaml,semantic.yaml,
// knowledge.md,evals.yaml}), and the pack a deployment declares with ORG_CONFIG_PACK,
// parsed in memory for the prompts while no config is saved (getPromptConfig).
// Unlike bootstrap, which also takes a path, the prompts only read a bare name
// under the packs directory: they must not render from an arbitrary file on disk.

const PACK_NAME = /^[a-z0-9][a-z0-9-]*$/;

type Env = Record<string, string | undefined>;

/**
 * The packs directory, where a bare pack name resolves: QN_PACKS_DIR (absolute,
 * or relative to the app root), else packs/ in the app root. Deployment config,
 * read from the env only, never from a request: it decides which files the
 * prompts may render from.
 */
export function packsRoot(env: Env = process.env, cwd = process.cwd()): string {
  const dir = env.QN_PACKS_DIR?.trim();
  return dir ? path.resolve(cwd, dir) : path.join(cwd, 'packs');
}

/** <packs dir>/<name>. Throws unless `name` is a bare pack name, so it can't leave the packs directory. */
export function resolvePackDir(name: string, env: Env = process.env, cwd = process.cwd()): string {
  if (!isPackName(name)) throw new Error(`"${name}" is not a pack name under the packs directory`);
  return path.join(packsRoot(env, cwd), name);
}

export interface PackLocation {
  dir: string;
  /** How the version note names the pack, e.g. "packs/acme". */
  label: string;
}

/** Whether `spec` is a bare pack name ("acme"), not a path. */
export function isPackName(spec: string): boolean {
  return PACK_NAME.test(spec);
}

/**
 * A bare name ("acme") means <name> in the packs directory (packsRoot);
 * anything else is a path, relative to the app root. A pack in the default
 * packs directory is labelled packs/<name>, as before QN_PACKS_DIR; one
 * elsewhere by its absolute directory.
 */
export function resolvePackLocation(spec: string, cwd = process.cwd(), env: Env = process.env): PackLocation {
  if (isPackName(spec)) {
    const dir = resolvePackDir(spec, env, cwd);
    return { dir, label: packsRoot(env, cwd) === path.join(cwd, 'packs') ? `packs/${spec}` : dir };
  }
  return { dir: path.resolve(cwd, spec), label: spec };
}

function readOptional(file: string): string {
  try {
    return readFileSync(file, 'utf8');
  } catch (err) {
    if ((err as NodeJS.ErrnoException).code === 'ENOENT') return '';
    throw err;
  }
}

/** The pack's files. org.yaml must exist; a missing semantic.yaml, knowledge.md or evals.yaml is empty. */
export function readOrgConfigPack(dir: string): OrgConfigFiles {
  return {
    orgYaml: readFileSync(path.join(dir, 'org.yaml'), 'utf8'),
    semanticYaml: readOptional(path.join(dir, 'semantic.yaml')),
    knowledgeMd: readOptional(path.join(dir, 'knowledge.md')),
    evalsYaml: readOptional(path.join(dir, 'evals.yaml')),
  };
}

// A failure is cached too: the pack on disk only changes with a deploy.
const cache = new Map<string, OrgConfig | Error>();
const warned = new Set<string>();

/**
 * The validated config of <packs dir>/<ORG_CONFIG_PACK>, or `undefined` when none is
 * declared or the value is not a pack name (a path, absolute or with `..`).
 * Cached per pack. Throws when the pack is missing or invalid, like bootstrap;
 * src/instrumentation.ts calls it at server start so that fails the start
 * rather than every run.
 */
export function getDeclaredPackConfig(spec = process.env.ORG_CONFIG_PACK, cwd = process.cwd()): OrgConfig | undefined {
  const name = spec?.trim();
  if (!name) return undefined;
  if (!isPackName(name)) {
    if (!warned.has(name)) {
      warned.add(name);
      console.warn(`[org-config] ORG_CONFIG_PACK="${name}" is not a pack name under the packs directory; the prompts ignore it`);
    }
    return undefined;
  }
  const { dir } = resolvePackLocation(name, cwd);
  let config = cache.get(dir);
  if (!config) {
    try {
      config = parseOrgConfigFiles(readOrgConfigPack(dir));
    } catch (err) {
      config = err instanceof Error ? err : new Error(String(err));
    }
    cache.set(dir, config);
  }
  if (config instanceof Error) throw config;
  return config;
}
