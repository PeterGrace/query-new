import { dataRequestTools, executeCreateDataTeamRequest, createDataTeamRequestSchema } from '../tools/linear';
import { unsetEnv } from './health';
import { connectorSettings, declaredPackSettings } from './settings';
import { unknownTool, type Connector } from './types';

// Filing a drafted data-team request as a Linear issue: Linear with
// `enableDataRequests`, a team to file into and a label. Its own connector so
// the tool and its prompt text are gated like any other. Files an issue, so it
// is not concurrency-safe.
export const dataRequestsConnector: Connector = {
  type: 'data-requests',
  tools: dataRequestTools,
  promptSection: () => undefined,
  async execute(name, toolInput, { connectors, userId, runId, dryRunLinear }) {
    if (name !== 'create_data_team_request') return unknownTool(name);
    // No Snowflake-connection guard here (D14/decisions.md) — this tool
    // never touches Snowflake, and guarding it would wrongly block filing
    // in sessions without a connection, which is exactly the "data isn't
    // here" case this tool serves.
    if (!userId || !runId) {
      return { type: 'error', error: 'userId and runId required for create_data_team_request' };
    }
    const args = createDataTeamRequestSchema.parse(toolInput);
    return await executeCreateDataTeamRequest(args, { userId, runId, dryRunLinear, settings: connectorSettings(connectors, 'linear') });
  },
  // The schema requires requestTeamKey and requestLabel with enableDataRequests.
  // With no stored config: the Linear key, LINEAR_DATA_TEAM_KEY, and the label
  // from the declared pack, which can also turn filing off (tools/linear.ts:
  // getDataRequestTarget).
  health: async (stored, deploymentEnv) => {
    if (!stored && !deploymentEnv) return { status: 'unconfigured', source: 'org-config' };
    if (stored) {
      const linear = stored.integrations.linear;
      if (!linear) return { status: 'unconfigured', source: 'org-config' };
      return { status: linear.enabled && linear.enableDataRequests ? 'ok' : 'disabled', source: 'org-config' };
    }
    const declared = declaredPackSettings('linear');
    if (declared && !declared.enableDataRequests) return { status: 'disabled', source: 'env' };
    const missing = unsetEnv('LINEAR_API_KEY', 'LINEAR_DATA_TEAM_KEY');
    if (!declared?.requestLabel) missing.push('integrations.linear.requestLabel (ORG_CONFIG_PACK)');
    return missing.length > 0 ? { status: 'unconfigured', source: 'env', missing } : { status: 'ok', source: 'env' };
  },
};
