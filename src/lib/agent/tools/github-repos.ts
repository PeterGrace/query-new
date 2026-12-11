import { z } from 'zod';
import type { ConnectorSettings } from '../connectors/types';
import { fetchRepoFile, searchRepoCode, type CodeSearchResult, type RepoTarget, type RepoToolNames } from './github';

// The github connector's tools: files and code search in the repos
// integrations.github.repos lists, and no others. The token may reach more (an
// App installed on every repo of an org, a PAT with its owner's access), so each
// call names one listed repo, and fetchRepoFile / searchRepoCode keep it there
// as they keep the dbt tools in the dbt repo.

export const GITHUB_REPO_TOOL_NAMES: RepoToolNames = { file: 'get_github_file', search: 'search_github_code' };

export const getGithubFileSchema = z.object({
  repo: z.string().describe('Repository, as "owner/name"'),
  path: z.string().describe('Path from the repo root (e.g., "src/analytics/events.ts")'),
  offset: z.number().int().min(0).optional().describe('Character offset to start reading from, for files too long to return at once'),
});

export const searchGithubCodeSchema = z.object({
  repo: z.string().describe('Repository, as "owner/name"'),
  query: z.string().describe('Search term (e.g., "project_created")'),
  path: z.string().optional().describe('Restrict search to a directory (e.g., "src/analytics")'),
});

// Tool definitions for Claude API
export const githubRepoTools = [
  {
    name: 'get_github_file',
    description:
      "Read a file from one of the GitHub repositories listed for the GitHub tools, such as application code that emits an event or reads a feature flag.",
    input_schema: {
      type: 'object' as const,
      properties: {
        repo: {
          type: 'string',
          description: 'Repository, as "owner/name"; one of the listed repositories',
        },
        path: {
          type: 'string',
          description: 'Path from the repo root (e.g., "src/analytics/events.ts")',
        },
        offset: {
          type: 'integer',
          description: 'Character offset to start reading from. Only needed when a previous read said the file was cut and gave the next offset.',
        },
      },
      required: ['repo', 'path'],
    },
  },
  {
    name: 'search_github_code',
    description:
      'Search code in one of the GitHub repositories listed for the GitHub tools, e.g. for where an event is tracked. One repository per call.',
    input_schema: {
      type: 'object' as const,
      properties: {
        repo: {
          type: 'string',
          description: 'Repository, as "owner/name"; one of the listed repositories',
        },
        query: {
          type: 'string',
          description: 'Search term (e.g., "project_created")',
        },
        path: {
          type: 'string',
          description: 'Restrict search to a directory (e.g., "src/analytics")',
        },
      },
      required: ['repo', 'query'],
    },
  },
];

/** The listed repo `requested` names, in any case, spelled as the config lists it. */
export function listedRepo(requested: string, repos: readonly string[]): string {
  const repo = repos.find((r) => r.toLowerCase() === requested.trim().toLowerCase());
  if (!repo) {
    throw new Error(`The GitHub tools only read ${repos.join(', ')}; ${JSON.stringify(requested)} is not one of them.`);
  }
  return repo;
}

function repoTarget(orgId: string, settings: ConnectorSettings<'github'>, requested: string): RepoTarget {
  // No env fallback (connectors/github.ts): only a stored section turns the tools on.
  if (settings.source !== 'org-config') throw new Error('The GitHub tools need integrations.github in the org config');
  const { repos, appId, installationId, privateKeyRef, tokenRef } = settings.config;
  return {
    orgId,
    repo: listedRepo(requested, repos),
    credentials: { source: 'org-config', appId, installationId, privateKeyRef, tokenRef },
    integration: 'github',
  };
}

export async function executeGetGithubFile(
  orgId: string,
  settings: ConnectorSettings<'github'>,
  args: z.infer<typeof getGithubFileSchema>
): Promise<string> {
  const target = repoTarget(orgId, settings, args.repo);
  const refused = (refusal: string) => `get_github_file can't read ${JSON.stringify(args.path)}: ${refusal}.`;
  return (await fetchRepoFile(target, args.path, refused)).text();
}

export async function executeSearchGithubCode(
  orgId: string,
  settings: ConnectorSettings<'github'>,
  args: z.infer<typeof searchGithubCodeSchema>
): Promise<CodeSearchResult> {
  const target = repoTarget(orgId, settings, args.repo);
  return searchRepoCode(target, args.query, args.path, { tool: 'search_github_code', repoLabel: 'the repository' });
}
