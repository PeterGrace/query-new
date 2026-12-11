import { dbtFileForModel, searchResultsForModel } from '../tools/github';
import {
  GITHUB_REPO_TOOL_NAMES,
  githubRepoTools,
  executeGetGithubFile,
  executeSearchGithubCode,
  getGithubFileSchema,
  searchGithubCodeSchema,
} from '../tools/github-repos';
import { configOrEnvHealth } from './health';
import { connectorSettings } from './settings';
import { unknownTool, type Connector } from './types';

/** GitHub repos beyond the dbt project: file reads and code search, in integrations.github.repos only. */
export const githubConnector: Connector = {
  type: 'github',
  tools: githubRepoTools,
  concurrencySafe: ['get_github_file', 'search_github_code'],
  promptSection: () => undefined,
  async execute(name, toolInput, { connectors, orgId }) {
    // Secrets are per org; a call outside a run's org has none.
    if (!orgId) return { type: 'error', error: 'The GitHub tools need the run\'s org' };
    const settings = connectorSettings(connectors, 'github');
    switch (name) {
      case 'get_github_file': {
        const args = getGithubFileSchema.parse(toolInput);
        const result = await executeGetGithubFile(orgId, settings, args);
        return { type: 'data', data: result, modelData: dbtFileForModel(result, args.path, args.offset, GITHUB_REPO_TOOL_NAMES) };
      }
      case 'search_github_code': {
        const args = searchGithubCodeSchema.parse(toolInput);
        const result = await executeSearchGithubCode(orgId, settings, args);
        return { type: 'data', data: result, modelData: searchResultsForModel(result, GITHUB_REPO_TOOL_NAMES) };
      }
      default:
        return unknownTool(name);
    }
  },
  // No env fallback, for the deployment's org too: off until a stored config sets integrations.github.
  health: async (stored, deploymentEnv) => configOrEnvHealth(stored, 'github', () => ['integrations.github'], deploymentEnv),
};
