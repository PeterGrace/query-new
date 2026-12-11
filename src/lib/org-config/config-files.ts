import type { OrgConfigFileName } from './diff';
import type { OrgConfigFiles } from './loader';
import { KNOWLEDGE_MAX_CHARS } from './schema';

// The org config files as Settings → Admin → Config files edits them, one
// whole file at a time. Shared by the API routes and the page.

export const CONFIG_FILE_NAMES = ['knowledge.md', 'semantic.yaml', 'org.yaml', 'evals.yaml'] as const satisfies readonly OrgConfigFileName[];

export const CONFIG_FILE_KEYS: Record<OrgConfigFileName, keyof OrgConfigFiles & string> = {
  'org.yaml': 'orgYaml',
  'semantic.yaml': 'semanticYaml',
  'knowledge.md': 'knowledgeMd',
  'evals.yaml': 'evalsYaml',
};

/** The request bound on a YAML file, as the semantic layer's YAML edit. */
export const YAML_FILE_MAX_CHARS = 200_000;

/**
 * The most a request may carry for each file. knowledge.md's real limit is the
 * schema's (KNOWLEDGE_MAX_CHARS), reported as a config issue like any other;
 * the request bound only keeps a runaway body out.
 */
export const CONFIG_FILE_REQUEST_MAX_CHARS: Record<OrgConfigFileName, number> = {
  'org.yaml': YAML_FILE_MAX_CHARS,
  'semantic.yaml': YAML_FILE_MAX_CHARS,
  'knowledge.md': KNOWLEDGE_MAX_CHARS * 5,
  'evals.yaml': YAML_FILE_MAX_CHARS,
};

/** The size each file may be saved at: the schema's cap for knowledge.md, the request bound for the YAML files. */
export const CONFIG_FILE_MAX_CHARS: Record<OrgConfigFileName, number> = {
  'org.yaml': YAML_FILE_MAX_CHARS,
  'semantic.yaml': YAML_FILE_MAX_CHARS,
  'knowledge.md': KNOWLEDGE_MAX_CHARS,
  'evals.yaml': YAML_FILE_MAX_CHARS,
};

export function isConfigFileName(name: string): name is OrgConfigFileName {
  return (CONFIG_FILE_NAMES as readonly string[]).includes(name);
}

/** The Config files page's /settings/admin/files?file=semantic.yaml&line=12, which opens that tab at that line. */
export function configFileHref(file: OrgConfigFileName, line?: number | null): string {
  const params = new URLSearchParams({ file });
  if (line) params.set('line', String(line));
  return `/settings/admin/files?${params}`;
}

/** The tab and line a configFileHref asks for; a param that isn't one is ignored, and a repeated one counts once. */
export function configFileDeepLink({ file, line }: { file?: string | string[]; line?: string | string[] }): { initialFile?: OrgConfigFileName; initialLine?: number } {
  const name = Array.isArray(file) ? file[0] : file;
  const lineText = Array.isArray(line) ? line[0] : line;
  if (!name || !isConfigFileName(name)) return {};
  const initialLine = lineText && /^\d+$/.test(lineText) && Number(lineText) > 0 ? Number(lineText) : undefined;
  return { initialFile: name, initialLine };
}
