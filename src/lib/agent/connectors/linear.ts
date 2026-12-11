import {
  linearTools,
  executeListLinearIssues,
  executeListLinearTeams,
  executeListLinearProjects,
  listLinearIssuesSchema,
  listLinearTeamsSchema,
  listLinearProjectsSchema,
} from '../tools/linear';
import { columnarRows } from '@/lib/dashboards/data-sources/adapter';
import { configOrEnvHealth, unsetEnv } from './health';
import { connectorSettings } from './settings';
import { unknownTool, type Connector } from './types';

// Read-only; filing a data-team request is data-requests.ts.
export const linearConnector: Connector = {
  type: 'linear',
  tools: linearTools,
  concurrencySafe: ['list_linear_issues', 'list_linear_teams', 'list_linear_projects'],
  promptSection: () => undefined,
  async execute(name, toolInput, { connectors }) {
    const settings = connectorSettings(connectors, 'linear');
    switch (name) {
      case 'list_linear_issues':
        return { type: 'data', data: await executeListLinearIssues(listLinearIssuesSchema.parse(toolInput), settings) };
      case 'list_linear_teams':
        return { type: 'data', data: await executeListLinearTeams(listLinearTeamsSchema.parse(toolInput), settings) };
      case 'list_linear_projects':
        return { type: 'data', data: await executeListLinearProjects(listLinearProjectsSchema.parse(toolInput), settings) };
      default:
        return unknownTool(name);
    }
  },
  dataSources: [
    {
      // Linear's limit is ~5,000 req/hr and is complexity- rather than rate-based,
      // so widgets refresh in parallel (no `rateLimited`) — unlike Front's 50/min.
      tool: 'list_linear_issues',
      execute: (args, connectors) => executeListLinearIssues(listLinearIssuesSchema.parse(args), connectorSettings(connectors, 'linear')),
      normalize: columnarRows,
      pushDown: {
        team_key: 'scalar',
        assignee_email: 'scalar',
        project_name: 'scalar',
        state_types: 'array',
        created_after: 'scalar',
        created_before: 'scalar',
      },
    },
    {
      tool: 'list_linear_projects',
      execute: (args, connectors) => executeListLinearProjects(listLinearProjectsSchema.parse(args), connectorSettings(connectors, 'linear')),
      normalize: columnarRows,
      pushDown: { team_key: 'scalar' },
    },
  ],
  health: async (stored, deploymentEnv) => configOrEnvHealth(stored, 'linear', () => unsetEnv('LINEAR_API_KEY'), deploymentEnv),
};
