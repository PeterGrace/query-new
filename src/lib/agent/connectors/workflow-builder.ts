import {
  workflowAppTools,
  executeWriteAppFiles,
  executeReadAppFiles,
  executeSaveAppQuery,
  executeDeleteAppQuery,
} from '../tools/workflow-app';
import {
  workflowBuilderTools,
  executeCreateWorkflow,
  executeUpdateWorkflow,
  executeListAvailableTools,
} from '../tools/workflow-builder';
import { analysisTools } from './analysis';
import { CHAT_ONLY_PAPER_TOOLS } from '../tools/paper';
import { builtinHealth } from './health';
import { unknownTool, type Connector } from './types';

/** The workflow builder: the app workbench (WebContainer) and saving workflows. */
export const workflowBuilderConnector: Connector = {
  type: 'workflow-builder',
  tools: [...workflowAppTools, ...workflowBuilderTools],
  concurrencySafe: ['list_available_tools'],
  promptSection: () => undefined,
  async execute(name, toolInput, { connectors, userId, actingUserId, orgId, snowflakeConnection, connectionId, connections, runId, signal }) {
    if (name === 'list_available_tools') {
      // What a workflow may enable: run.ts filters the chat tools by allowed_tools. Not the web chat's own (a workflow's session is no chat to save).
      return { type: 'data', data: executeListAvailableTools(analysisTools(connectors.enabled).filter((t) => !CHAT_ONLY_PAPER_TOOLS.includes(t.name))) };
    }
    if (!userId) return { type: 'error', error: `userId required for ${name}` };
    if (!orgId) return { type: 'error', error: `orgId required for ${name}` };
    switch (name) {
      case 'create_workflow':
        return { type: 'data', data: await executeCreateWorkflow(userId, orgId, toolInput as unknown as Parameters<typeof executeCreateWorkflow>[2], actingUserId) };
      case 'update_workflow':
        return { type: 'data', data: await executeUpdateWorkflow(userId, orgId, toolInput as unknown as Parameters<typeof executeUpdateWorkflow>[2], actingUserId) };
      case 'write_app_files':
        return { type: 'data', data: await executeWriteAppFiles(userId, orgId, toolInput as unknown as Parameters<typeof executeWriteAppFiles>[2]) };
      case 'read_app_files':
        return { type: 'data', data: await executeReadAppFiles(userId, orgId, toolInput as unknown as Parameters<typeof executeReadAppFiles>[2]) };
      case 'save_app_query':
        return {
          type: 'data',
          data: await executeSaveAppQuery(userId, orgId, snowflakeConnection, toolInput as unknown as Parameters<typeof executeSaveAppQuery>[3], runId, connectionId, signal, connections),
        };
      case 'delete_app_query':
        return { type: 'data', data: await executeDeleteAppQuery(userId, orgId, toolInput as unknown as Parameters<typeof executeDeleteAppQuery>[2]) };
      default:
        return unknownTool(name);
    }
  },
  health: builtinHealth,
};
